"use strict";

const net = require("node:net");
const tls = require("node:tls");
const http = require("node:http");
const https = require("node:https");
const { runCheck } = require("./check");
const { assessAdvisory } = require("./advisory");

function unknown(summary, evidence = {}) { return { status: "unknown", summary, evidence }; }

function tcpBanner(target, scheme, { signal, phase = () => {} }) {
  phase(0, "running", "正在建立 SSH 端口 TCP 连接。");
  return new Promise(resolve => {
    const socket = net.connect({ host: target.host, port: target.sshPort });
    let buffer = Buffer.alloc(0), done = false;
    const stop = () => finish(unknown("检测已取消。"));
    const timer = setTimeout(() => finish(unknown("读取 SSH 标识超时。")), target.timeoutSeconds * 1000);
    function finish(result) {
      if (done) return; done = true;
      clearTimeout(timer); signal?.removeEventListener("abort", stop); socket.destroy(); resolve(result);
    }
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) return stop();
    socket.once("connect", () => { phase(0, "done", "SSH 端口 TCP 连接已建立。"); phase(1, "running", "等待读取服务器标识。"); });
    socket.on("error", error => finish(unknown(`TCP 连接失败：${error.message}`)));
    socket.on("close", () => finish(unknown("服务在发送完整 SSH 标识前关闭连接。")));
    socket.on("data", chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > 4096) return finish(unknown("服务标识超过 4 KiB 限制。"));
      const lines = buffer.toString("utf8").split(/\r?\n/);
      for (const line of lines.slice(0, -1)) {
        if (line.startsWith("SSH-")) {
          phase(1, "done", "已读取完整 SSH 标识。"); phase(2, "done", "完成标识比对并记录证据。", { banner: line.slice(0, 255) });
          return finish({ status: line.startsWith(scheme.options.prefix) ? "observed" : "attention", summary: line.startsWith(scheme.options.prefix) ? "已识别 SSH-2.0 服务；这不代表无漏洞。" : "SSH 标识与方案预期不一致。", evidence: { banner: line.slice(0, 255) } });
        }
      }
    });
  });
}

function certificate(target, scheme, { signal, phase = () => {} }) {
  if (target.webProtocol !== "https") return Promise.resolve({ status: "not_applicable", summary: "目标选择 HTTP，未进行 TLS 检查。", evidence: {} });
  phase(0, "running", "正在连接 TLS 端口。");
  return new Promise(resolve => {
    // This one connection intentionally collects certificate evidence on failure.
    // No HTTP request, credentials or application data are sent over an untrusted TLS connection.
    const socket = tls.connect({ host: target.host, port: target.webPort, servername: net.isIP(target.host) ? undefined : target.host, rejectUnauthorized: false });
    let done = false;
    const stop = () => finish(unknown("检测已取消。"));
    const timer = setTimeout(() => finish(unknown("TLS 握手超时。")), target.timeoutSeconds * 1000);
    function finish(result) {
      if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); socket.destroy(); resolve(result);
    }
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) return stop();
    socket.once("connect", () => { phase(0, "done", "TLS 端口 TCP 连接已建立。"); phase(1, "running", "正在采集证书与本机信任校验结果。"); });
    socket.on("error", error => finish(unknown(`TLS 连接失败：${error.message}`)));
    socket.on("close", () => finish(unknown("TLS 证据采集前连接已关闭。")));
    socket.once("secureConnect", () => {
      try {
        phase(1, "done", "TLS 握手完成，已获取证书。"); phase(2, "running", "正在计算证书有效期限并检查主机名。");
        const cert = socket.getPeerCertificate();
        const from = Date.parse(cert.valid_from), until = Date.parse(cert.valid_to), now = Date.now();
        if (!Number.isFinite(from) || !Number.isFinite(until)) return finish(unknown("未获取有效证书日期。"));
        const mismatch = tls.checkServerIdentity(target.host, cert);
        const remainingDays = Math.floor((until - now) / 86400000);
        const evidence = { subject: cert.subject?.CN || "", issuer: cert.issuer?.CN || "", validFrom: new Date(from).toISOString(), validTo: new Date(until).toISOString(), remainingDays, fingerprint: cert.fingerprint256, trustedByLocalCA: socket.authorized, trustError: socket.authorizationError ? String(socket.authorizationError) : null, hostnameMatches: !mismatch };
        phase(2, "done", "证书日期与主机名检查完成。", { remainingDays }); phase(3, "done", "已汇总证书验证证据；不会发送应用数据。");
        if (from > now || until <= now || mismatch) return finish({ status: "risk", summary: mismatch ? "证书与目标主机名不匹配。" : "证书已过期或尚未生效。", evidence });
        if (!socket.authorized) return finish({ status: "attention", summary: "本机 CA 无法验证证书链；请核对中间证书与企业私有 CA。", evidence });
        if (remainingDays <= scheme.options.warningDays) return finish({ status: "attention", summary: `证书将在 ${remainingDays} 天内到期。`, evidence });
        finish({ status: "clear", summary: "当前证书期限、主机名和本机信任校验通过；未检查所有 TLS 漏洞。", evidence });
      } catch (error) { finish(unknown(`证书检查失败：${error.message}`)); }
    });
  });
}

function evaluateResponse(target, scheme, response) {
  const { statusCode, headers, body } = response;
  const explicitStatus = scheme.options.rules.some(rule => rule.source === "status");
  if (!explicitStatus && (statusCode < 200 || statusCode >= 300)) return unknown(`收到 HTTP ${statusCode}；未检查最终业务页面，不将错误页或重定向当作通过。`, { statusCode });
  const checks = scheme.options.rules.map(rule => {
    if (rule.httpsOnly && target.webProtocol !== "https") return { title: rule.title, skipped: true, reason: "仅适用于 HTTPS" };
    const value = rule.source === "status" ? String(statusCode) : rule.source === "body" ? body : String(headers[rule.name] || "");
    const matched = rule.operator === "missing" ? value === "" : rule.operator === "equals" ? value === rule.value : value.includes(rule.value);
    // Only return the matched literal for body rules, never dump a potentially sensitive whole page.
    return { title: rule.title, matched, source: rule.source, name: rule.name || null, observed: rule.source === "body" ? (matched && rule.operator !== "missing" ? rule.value : "正文已检查，不保存正文") : value.slice(0, 1000) };
  });
  const active = checks.filter(item => !item.skipped), hits = active.filter(item => item.matched);
  return { status: !active.length ? "not_applicable" : hits.length ? "risk" : "clear", summary: !active.length ? "所有规则均不适用于当前协议。" : hits.length ? `命中 ${hits.length} 项方案规则：${hits.map(item => item.title).join("；")}` : "本次响应未命中方案规则；不代表整个网站无漏洞。", evidence: { statusCode, path: scheme.options.path, method: scheme.options.method, checks } };
}

function webResponse(target, scheme, { signal, phase = () => {} }) {
  phase(0, "running", "正在连接指定 Web 服务。");
  return new Promise(resolve => {
    let done = false, request, response;
    const stop = () => finish(unknown("检测已取消。"));
    const timer = setTimeout(() => finish(unknown("HTTP 连接或响应超时。")), target.timeoutSeconds * 1000);
    function finish(result) {
      if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); response?.destroy(); request?.destroy(); resolve(result);
    }
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) return stop();
    try {
      request = (target.webProtocol === "https" ? https : http).request({
        host: target.host, port: target.webPort, path: scheme.options.path, method: scheme.options.method,
        // Standard verification remains enabled for HTTP over TLS. No redirects, cookies or credentials.
        rejectUnauthorized: true, maxHeaderSize: 16384, agent: false,
        headers: { "User-Agent": "Server-Vulnerability-Check/2.0", "Accept": "*/*", "Connection": "close", "Accept-Encoding": "identity" },
      }, incoming => {
        response = incoming;
        phase(1, "done", `已收到 HTTP ${incoming.statusCode} 响应，不跟随重定向。`);
        phase(2, "running", "正在读取规则需要的响应证据。");
        let size = 0;
        const chunks = [];
        incoming.on("data", chunk => {
          size += chunk.length;
          if (size > 65536) return finish(unknown("响应正文超过 64 KiB，未对截断正文作安全判定。", { statusCode: incoming.statusCode }));
          chunks.push(chunk);
        });
        incoming.on("aborted", () => finish(unknown("HTTP 响应在完成前中断。")));
        incoming.on("error", error => finish(unknown(`HTTP 响应失败：${error.message}`)));
        incoming.on("end", () => {
          const result = evaluateResponse(target, scheme, { statusCode: incoming.statusCode, headers: incoming.headers, body: Buffer.concat(chunks).toString("utf8") });
          phase(2, "done", "响应已完整读取，完成规则判断。"); phase(3, "done", "已记录检测结果和最小必要证据，不保存完整页面。"); finish(result);
        });
      });
      request.once("socket", socket => socket.once("connect", () => { phase(0, "done", "Web 端口 TCP 连接已建立。"); phase(1, "running", `发送 ${scheme.options.method} ${scheme.options.path}，不携带凭据。`); }));
      request.on("error", error => finish(unknown(`HTTP 请求失败：${error.message}`)));
      request.end();
    } catch (error) { finish(unknown(`HTTP 请求参数错误：${error.message}`)); }
  });
}

async function runDriver(target, scheme, context) {
  if (scheme.driver === "http-response" && scheme.options.pathInput) {
    const inputPath = context.inputs?.[scheme.options.pathInput] ?? scheme.inputs?.find(field => field.id === scheme.options.pathInput)?.default;
    if (!inputPath) return { status: "needs_input", summary: "请在信息引导区填写检测路径。", evidence: {} };
    if (typeof inputPath !== "string" || inputPath.length > 512 || !inputPath.startsWith("/") || inputPath.startsWith("//") || /[\x00-\x20\x7f#]/.test(inputPath)) return unknown("用户输入路径无效；只允许指定目标内的相对路径，未发送请求。");
    scheme = { ...scheme, options: { ...scheme.options, path: inputPath } };
  }
  if (scheme.driver === "advisory-assessment") return assessAdvisory(target, scheme, context);
  if (scheme.driver === "openssh-long-password") {
    const report = await runCheck({ host: target.host, port: target.sshPort, username: context.inputs?.testUsername || target.username, timeoutSeconds: target.timeoutSeconds, expectedFingerprint: target.expectedFingerprint }, { signal: context.signal, onEvent: context.onProbe });
    const statuses = { bypass_observed: "risk", not_observed: "clear", baseline_anomaly: "attention", partial_bypass: "attention", inconclusive: "unknown" };
    return { status: statuses[report.verdict.code], summary: report.verdict.detail, evidence: { fingerprint: report.fingerprint, attempts: report.attempts, verdict: report.verdict }, legacyReport: report };
  }
  context.log("info", "开始外部协议检测", { driver: scheme.driver, port: scheme.driver === "tcp-banner" ? target.sshPort : target.webPort, path: scheme.options.path || null });
  const result = await ({ "tcp-banner": tcpBanner, "tls-certificate": certificate, "http-response": webResponse })[scheme.driver](target, scheme, context);
  context.log(result.status === "unknown" ? "warn" : "info", result.summary, result.evidence);
  return result;
}

module.exports = { runDriver, evaluateResponse };
