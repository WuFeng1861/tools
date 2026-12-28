"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { validateOptions } = require("./check");
const { runDriver } = require("./drivers");
const { collectInputs } = require("./inputs");

function validateTarget(input = {}) {
  const ssh = validateOptions({ host: input.host, port: input.sshPort ?? 22, username: input.username || "probe", timeoutSeconds: input.timeoutSeconds ?? 10, expectedFingerprint: input.expectedFingerprint });
  const webPort = Number(input.webPort ?? 443), webProtocol = input.webProtocol ?? "https", platform = input.platform ?? "any";
  if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) throw new Error("Web 端口范围为 1–65535。");
  if (!["http", "https"].includes(webProtocol) || !["any", "linux", "windows"].includes(platform)) throw new Error("协议或服务器系统选项无效。");
  return { host: ssh.host, sshPort: ssh.port, webPort, webProtocol, username: input.username || "", expectedFingerprint: ssh.expectedFingerprint, timeoutSeconds: ssh.timeoutSeconds, platform };
}

function safeValue(value) {
  // Never persist arbitrary input properties such as password/privateKey/token.
  const clean = JSON.stringify(value, (key, item) => {
    if (/^(password|privateKey|passphrase|authorization|cookie|set-cookie|token)$/i.test(key)) return "[redacted]";
    if (typeof item === "string") return item.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, 16000);
    return item;
  });
  return JSON.parse(clean);
}

class Engine {
  constructor({ catalog, dataDir = path.join(__dirname, "data", "reports"), driver = runDriver } = {}) { this.catalog = catalog; this.dataDir = dataDir; this.driver = driver; this.jobs = new Map(); this.active = null; }
  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    const names = (await fs.readdir(this.dataDir)).filter(name => /^[0-9a-f-]{36}\.json$/.test(name)).sort();
    const loaded = [];
    for (const name of names) {
      try {
        const stat = await fs.stat(path.join(this.dataDir, name));
        if (stat.size > 2 * 1024 * 1024) continue;
        const report = JSON.parse(await fs.readFile(path.join(this.dataDir, name), "utf8"));
        if (report.schemaVersion === 2 && report.id === name.slice(0, -5) && Array.isArray(report.results) && Array.isArray(report.logs) && report.finishedAt) loaded.push(report);
      } catch { /* Corrupt individual reports do not prevent other history from opening. */ }
    }
    loaded.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    for (const report of loaded.slice(0, 30)) this.jobs.set(report.id, safeValue(report));
  }
  list() { return [...this.jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(job => ({ id: job.id, target: job.target, startedAt: job.startedAt, finishedAt: job.finishedAt, status: job.status, counts: job.counts, schemeCount: job.results.length })); }
  get(id) { const job = this.jobs.get(id); if (!job) throw new Error("报告不存在。"); return safeValue(job); }
  start(input) {
    if (this.active) throw new Error("已有检测运行中，请等待结束或取消。");
    if (!Array.isArray(input.schemeIds) || !input.schemeIds.length || input.schemeIds.length > 60 || new Set(input.schemeIds).size !== input.schemeIds.length) throw new Error("请选择 1–60 个不重复的检测方案。");
    const target = validateTarget(input.target);
    const schemes = input.schemeIds.map(id => this.catalog.get(id));
    const collected = Object.fromEntries(schemes.map(scheme => [scheme.id, collectInputs(scheme, input.schemeInputs?.[scheme.id], target)]));
    let baseline = null;
    if (input.retestOf) {
      const previous = this.get(input.retestOf);
      if (!previous.finishedAt || JSON.stringify(previous.target) !== JSON.stringify(target)) throw new Error("复测必须使用已完成报告中的相同目标及连接参数。");
      if (schemes.some(scheme => !previous.results.some(result => result.scheme.id === scheme.id))) throw new Error("复测方案不在原报告中。");
      const inputChanges = {};
      for (const scheme of schemes) {
        const before = previous.schemeInputs?.[scheme.id] || {}, after = collected[scheme.id].values;
        const changed = Object.keys(after).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
        if (changed.length) inputChanges[scheme.id] = changed;
      }
      baseline = { reportId: previous.id, finishedAt: previous.finishedAt, reason: input.retestReason === "information-update" ? "information-update" : "post-repair", statuses: Object.fromEntries(previous.results.map(result => [result.scheme.id, result.status])), inputChanges };
    }
    const activeCve = schemes.some(item => item.driver === "openssh-long-password" && (target.platform === "any" || item.platforms.includes("any") || item.platforms.includes(target.platform)));
    if (activeCve && input.allowAuthProbe !== true) throw new Error("长密码方案需要确认最多 3 次随机密码认证测试。无需真实密码或私钥。");
    const id = crypto.randomUUID(), controller = new AbortController();
    const job = { schemaVersion: 2, id, status: "running", target, baseline, schemeInputs: Object.fromEntries(schemes.map(scheme => [scheme.id, collected[scheme.id].values])), repairNote: typeof input.repairNote === "string" ? input.repairNote.slice(0, 2000) : "", startedAt: new Date().toISOString(), finishedAt: null, logs: [], counts: {}, results: schemes.map(scheme => ({ scheme, inputErrors: collected[scheme.id].errors, previousStatus: baseline?.statuses[scheme.id] || null, status: "queued", summary: "等待检测", startedAt: null, finishedAt: null, steps: scheme.flow.map((title, index) => ({ id: `flow-${index}`, title, status: "pending" })), evidence: null })) };
    this.jobs.set(id, job); this.active = { id, controller };
    const promise = this.execute(job, controller).finally(() => { if (this.active?.id === id) this.active = null; });
    // Keep async failures observable in the report instead of creating an unhandled rejection.
    promise.catch(() => {});
    return this.get(id);
  }
  log(job, schemeId, level, message, details) {
    if (job.logs.length < 1000) job.logs.push(safeValue({ at: new Date().toISOString(), schemeId, level, message, details: details || null }));
  }
  cancel(id) {
    if (this.active?.id !== id) throw new Error("该检测已结束或不存在。");
    this.log(this.jobs.get(id), null, "warn", "用户请求取消；已发送的网络请求可能已被服务器记录。");
    this.active.controller.abort();
  }
  async execute(job, controller) {
    const signal = controller.signal;
    const discoveryCache = new Map();
    try {
      this.log(job, null, "info", "任务开始；无管理登录、无远端命令执行。方案逐个运行。", { host: job.target.host, schemeCount: job.results.length });
      if (job.baseline) this.log(job, null, "info", job.baseline.reason === "information-update" ? "用户补充或更新信息后重新核验；工具未执行任何修复。" : "用户发起修复后复测；修复由用户自行完成，工具未执行修复。", job.baseline);
      for (const result of job.results) {
        if (signal.aborted) { result.status = "cancelled"; result.summary = "任务取消，未执行此方案。"; for (const step of result.steps) step.status = "skipped"; continue; }
        const scheme = result.scheme;
        if (job.target.platform !== "any" && !scheme.platforms.includes("any") && !scheme.platforms.includes(job.target.platform)) {
          result.status = "not_applicable"; result.summary = "方案不适用于所选系统；未发出检测请求。"; for (const step of result.steps) step.status = "skipped";
          this.log(job, scheme.id, "info", result.summary); continue;
        }
        const canCollectFirst = scheme.driver === "advisory-assessment" && scheme.options.discovery;
        const blockingInputs = result.inputErrors.some(error => !canCollectFirst || !["installed", "productVersion"].includes(error.field));
        if (blockingInputs || scheme.driver === "openssh-long-password" && !job.target.username && !job.schemeInputs[scheme.id].testUsername) {
          if (!result.inputErrors.length) result.inputErrors.push({ field: "username", message: "请填写被测账号名，无需真实密码。" });
          result.status = "needs_input"; result.summary = "需要用户补充信息；该方案尚未发送检测请求。";
          result.steps[0].status = "needs_input"; result.steps[0].detail = result.inputErrors.map(item => item.message).join("；");
          for (const step of result.steps.slice(1)) step.status = "skipped";
          this.log(job, scheme.id, "warn", result.summary, { missingInputs: result.inputErrors }); continue;
        }
        result.startedAt = new Date().toISOString(); result.status = "running";
        this.log(job, scheme.id, "info", `开始方案：${scheme.name}`, { version: scheme.version, flow: scheme.flow });
        const onProbe = event => {
          const index = { "password-32": 0, "password-257": 1, "password-512": 2 }[event.id];
          if (index === undefined) return;
          const step = result.steps[index];
          if (event.type === "start") { step.status = "running"; step.startedAt = new Date().toISOString(); }
          else { step.status = event.status === "inconclusive" ? "unknown" : "done"; step.detail = event.detail; step.durationMs = event.durationMs; step.finishedAt = new Date().toISOString(); }
          this.log(job, scheme.id, event.type === "start" ? "info" : event.status === "inconclusive" ? "warn" : "info", event.type === "start" ? event.title : event.detail, event);
        };
        const phase = (index, status, message, details) => {
          const step = result.steps[index];
          if (!step) return;
          step.status = status; if (message) step.detail = message;
          if (status === "running") step.startedAt = new Date().toISOString();
          if (status === "done") step.finishedAt = new Date().toISOString();
          this.log(job, scheme.id, "info", message || step.title, { phase: index + 1, status, ...details });
        };
        try {
          const output = await this.driver(job.target, scheme, { signal, onProbe, phase, cache: discoveryCache, inputs: job.schemeInputs[scheme.id], log: (level, message, details) => this.log(job, scheme.id, level, message, details) });
          if (output.inputErrors) result.inputErrors = output.inputErrors;
          if (output.resolvedInputs) result.resolvedInputs = output.resolvedInputs;
          result.status = signal.aborted ? "cancelled" : output.status;
          result.summary = output.summary;
          result.evidence = safeValue(output.evidence || {});
          // Generic phases are transparent declarative flow descriptions; outcomes are not invented per phase.
          if (scheme.driver === "openssh-long-password") {
            for (const step of result.steps.slice(0, 3)) if (step.status === "pending") { step.status = "skipped"; step.detail = "前序成功、异常或取消后未继续尝试。"; }
            result.steps[3].status = "done";
          } else for (const step of result.steps) {
            if (result.status === "not_applicable") step.status = "skipped";
            else if (step.status === "running") step.status = result.status === "unknown" ? "unknown" : result.status === "cancelled" ? "skipped" : "done";
            else if (step.status === "pending") step.status = "skipped";
          }
        } catch (error) {
          result.status = signal.aborted ? "cancelled" : "unknown"; result.summary = `检测未完成：${error.message}`;
          for (const step of result.steps) if (["pending", "running"].includes(step.status)) step.status = "unknown";
          this.log(job, scheme.id, "error", result.summary);
        }
        result.finishedAt = new Date().toISOString();
        this.log(job, scheme.id, "info", `方案结束：${result.summary}`, { status: result.status });
      }
      job.status = signal.aborted ? "cancelled" : "completed";
    } catch (error) { job.status = "failed"; this.log(job, null, "error", error.message); }
    finally {
      job.finishedAt = new Date().toISOString();
      job.counts = job.results.reduce((counts, result) => { counts[result.status] = (counts[result.status] || 0) + 1; return counts; }, {});
      this.log(job, null, "info", "任务结束。阴性结果只适用于本次检测范围。", job.counts);
      try {
        const temp = path.join(this.dataDir, `${job.id}.tmp`), dest = path.join(this.dataDir, `${job.id}.json`);
        await fs.writeFile(temp, JSON.stringify(safeValue(job), null, 2), { mode: 0o600 });
        await fs.rename(temp, dest);
        const list = this.list();
        for (const old of list.slice(30)) { await fs.unlink(path.join(this.dataDir, `${old.id}.json`)).catch(() => {}); this.jobs.delete(old.id); }
      } catch (error) { this.log(job, null, "warn", `本地报告保存失败，仍可从当前页面导出：${error.message}`); }
    }
  }
}

module.exports = { Engine, validateTarget, safeValue };
