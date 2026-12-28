"use strict";

const crypto = require("node:crypto");
const net = require("node:net");
const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const { Client } = require("ssh2");

const SOURCES = [
  "https://www.cve.org/CVERecord?id=CVE-2026-123158",
  "https://www.openssh.org/txt/release-10.6p2",
  "https://alpinelinux.org/posts/2026-11-05-openssh-password-authentication-bypass/",
];

function validateOptions(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("请填写检测参数。");
  let host = typeof input.host === "string" ? input.host.trim() : "";
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host || host.length > 253 || (!net.isIP(host) && !/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(host))) {
    throw new Error("主机应为单个 IP 或域名，不含协议、端口、路径或地址段。");
  }
  const username = input.username;
  if (typeof username !== "string" || !username || Buffer.byteLength(username) > 128 || /[\x00-\x20\x7f]/.test(username)) throw new Error("请输入有效的单个账号名（最多 128 字节，无空白或控制字符）。");
  const port = input.port === undefined ? 22 : Number(input.port);
  const timeoutSeconds = input.timeoutSeconds === undefined ? 10 : Number(input.timeoutSeconds);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("端口范围为 1–65535。");
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 30) throw new Error("每次连接超时范围为 1–30 秒。");
  const expectedFingerprint = typeof input.expectedFingerprint === "string" ? input.expectedFingerprint.trim() : "";
  if (expectedFingerprint && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(expectedFingerprint)) throw new Error("主机指纹格式为 SHA256: 加 43 个 Base64 字符（不带等号）。");
  return { host, port, username, timeoutSeconds, expectedFingerprint };
}

// ASCII gives unambiguous byte lengths. Generated credentials are never returned or persisted.
function randomPassword(bytes) {
  return crypto.randomBytes(bytes).toString("base64url").slice(0, bytes);
}

function probe(options, bytes, expectedFingerprint, signal) {
  return new Promise(resolve => {
    const started = performance.now(), client = new Client();
    let completed = false, sent = false;
    const result = { bytes, status: "inconclusive", passwordSent: false, fingerprint: null, greeting: null, methods: null };
    function finish(status, detail) {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      result.status = status;
      result.detail = detail;
      result.passwordSent = sent;
      result.durationMs = Math.round(performance.now() - started);
      client.destroy();
      resolve(result);
    }
    const abort = () => finish("inconclusive", "检测已取消。");
    const timer = setTimeout(() => finish("inconclusive", "连接或认证超时，不能据此判断安全。"), options.timeoutSeconds * 1000);
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    client.on("greeting", value => { result.greeting = String(value).slice(0, 255); });
    client.on("ready", () => finish(sent ? "accepted" : "unexpected_accept", sent ? "服务器返回 SSH 认证成功。" : "服务器未验证测试密码即返回认证成功。"));
    client.on("error", error => finish("inconclusive", `SSH 连接失败：${String(error.message).slice(0, 300)}`));
    client.on("close", () => finish("inconclusive", "连接在得到明确认证结果前关闭。"));
    try {
      client.connect({
        host: options.host, port: options.port, username: options.username,
        readyTimeout: options.timeoutSeconds * 1000,
        // Deliberately omit password/privateKey/agent and implement exactly one password request.
        // No none/publickey/keyboard-interactive fallback and no session or command channel.
        hostVerifier(key) {
          result.fingerprint = `SHA256:${crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
          if (expectedFingerprint && result.fingerprint !== expectedFingerprint) {
            finish("inconclusive", "主机密钥指纹不匹配；未发送测试密码。负载均衡可能需要指定单台后端检测。");
            return false;
          }
          return true;
        },
        authHandler(methods, partial, callback) {
          if (completed) return callback(false);
          if (!sent) {
            sent = true;
            return callback({ type: "password", username: options.username, password: randomPassword(bytes) });
          }
          result.methods = Array.isArray(methods) ? methods : [];
          if (partial) finish("partial", "密码认证步骤被接受，但还需要其他认证因素；未完成登录。");
          else if (!result.methods.includes("password")) finish("unavailable", "服务器未接受密码认证，且未继续提供 password 方法；可能被策略限制。");
          else finish("rejected", "服务器明确拒绝该测试密码。");
          callback(false);
        },
      });
    } catch (error) { finish("inconclusive", `无法建立连接：${String(error.message).slice(0, 300)}`); }
  });
}

function verdict(attempts) {
  const baseline = attempts[0], long = attempts.slice(1);
  if (baseline?.status === "accepted" || baseline?.status === "unexpected_accept" || baseline?.status === "partial") {
    return { code: "baseline_anomaly", title: "短密码对照异常", detail: "随机短密码已被接受或部分接受，无法将现象归因于长密码漏洞；请检查账号认证策略。", exitCode: 3 };
  }
  if (long.some(item => item.status === "accepted") && baseline?.status === "rejected") {
    return { code: "bypass_observed", title: "发现长密码认证绕过行为", detail: "短密码被拒绝，而随机长密码完成 SSH 认证，与该漏洞表现一致。还需核对 musl、PAM 和账号配置以确认 CVE 归因。", exitCode: 1 };
  }
  if (long.some(item => item.status === "partial") && baseline?.status === "rejected") {
    return { code: "partial_bypass", title: "长密码认证步骤被接受", detail: "随机长密码通过了一个认证步骤，但仍需其他因素；未完成登录。请按潜在认证绕过排查。", exitCode: 3 };
  }
  if (baseline?.status === "rejected" && long.length === 2 && long.every(item => item.status === "rejected")) {
    return { code: "not_observed", title: "本次未观察到绕过", detail: "该账号在本次来源地址和策略下拒绝了 257、512 字节密码；这不能证明其他账号、配置或后端均安全。", exitCode: 0 };
  }
  return { code: "inconclusive", title: "无法得出结论", detail: "密码认证未开放、连接异常、主机指纹变化或检测中止。此结果不表示漏洞已修复。", exitCode: 2 };
}

async function runCheck(input, { signal, gapMs = 350, onEvent = () => {} } = {}) {
  const options = validateOptions(input), attempts = [];
  const startedAt = new Date().toISOString();
  let pinned = options.expectedFingerprint;
  for (const bytes of [32, 257, 512]) {
    if (signal?.aborted) break;
    onEvent({ type: "start", id: `password-${bytes}`, title: `${bytes} 字节随机密码认证测试`, bytes });
    const result = await probe(options, bytes, pinned, signal);
    attempts.push(result);
    onEvent({ type: "finish", id: `password-${bytes}`, status: result.status, detail: result.detail, durationMs: result.durationMs, fingerprint: result.fingerprint });
    if (result.fingerprint && !pinned) pinned = result.fingerprint;
    // A completed success is enough evidence; unknown/partial results must not be hidden by retries.
    if (result.status !== "rejected") break;
    if (bytes !== 512) {
      try { await delay(gapMs, undefined, { signal }); } catch { break; }
    }
  }
  return {
    schemaVersion: 1, cve: "CVE-2026-123158", startedAt, finishedAt: new Date().toISOString(),
    target: options, fingerprint: pinned || null,
    hostIdentity: options.expectedFingerprint ? "用户提供指纹校验" : "首次连接信任；后续连接固定该指纹（不能排除首次连接中间人）",
    verdict: verdict(attempts), attempts,
    scope: "单目标、单账号；最多 3 次密码认证；不打开会话、不执行命令、不修改远端文件。",
    limitations: [
      "阴性结果只适用于本次账号、来源地址、时间及服务器策略；普通已设密码账号可能无法反映此漏洞。",
      "无法从 SSH banner 确认 musl、UsePAM、shadow 字段或补丁回移状态，版本号不作为漏洞判据。",
      "正向结果确认认证行为，不能单凭此结果排除模拟服务、定制认证后端等其他原因。",
    ],
    remediation: "安装发行版针对此 CVE 的修复包（可能保留旧上游版本号）并重启 sshd；上游修复版为 10.6p2。无法更新时，检查包含 Match/Include 在内的有效配置并禁用密码认证，验证密钥登录后再关闭现有管理会话。",
    sources: SOURCES,
  };
}

module.exports = { validateOptions, runCheck, verdict };
