#!/usr/bin/env node
"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { Catalog } = require("./catalog");
const { Engine } = require("./engine");

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes("--help")) {
    console.log("用法：node scan-cli.js --host <IP/域名> --schemes <方案id,方案id> [--system any|linux|windows] [--ssh-port 22] [--web-port 443] [--protocol https|http] [--timeout 10] [--inputs-file inputs.json] [--json]，或使用 --auto 勾选全部免登录检测\n方案列表：node scan-cli.js --list\ninputs.json 格式为 {方案id:{输入字段id:值}}，仅包含非敏感版本 / 配置信息。\nOpenSSH 认证方案额外要求 --user <被测账号> --allow-auth；不需要真实凭据。\n退出码：0 本次未发现/已记录；1 发现问题；2 待补充/无法判断/取消/参数错误；3 需人工核对。所有修复均由管理员自行操作。"); return;
  }
  const catalog = new Catalog(); await catalog.load();
  if (args.includes("--list")) { for (const scheme of catalog.list()) console.log(`${scheme.id}\t${scheme.name}\t${scheme.driver}`); return; }
  const input = { target: {} }, flags = { "--host": "host", "--system": "platform", "--ssh-port": "sshPort", "--web-port": "webPort", "--protocol": "webProtocol", "--timeout": "timeoutSeconds", "--user": "username", "--fingerprint": "expectedFingerprint" };
  let json = false, automatic = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--json") { json = true; continue; }
    if (args[i] === "--auto") { automatic = true; continue; }
    if (args[i] === "--allow-auth") { input.allowAuthProbe = true; continue; }
    if (args[i] === "--inputs-file") {
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error("--inputs-file 缺少文件路径。");
      const bytes = await fs.readFile(args[++i]); if (bytes.length > 65536) throw new Error("输入文件不能超过 64 KiB。");
      input.schemeInputs = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); continue;
    }
    const flag = args[i];
    if ((!flags[flag] && flag !== "--schemes") || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`未知参数或缺少值：${flag}`);
    const value = args[++i];
    if (flag === "--schemes") input.schemeIds = value.split(","); else input.target[flags[flag]] = value;
  }
  if (automatic && input.schemeIds) throw new Error("--auto 与 --schemes 请二选一。");
  if (!input.schemeIds) input.schemeIds = catalog.list().filter(item => automatic ? item.driver !== "openssh-long-password" : !["openssh-long-password", "advisory-assessment"].includes(item.driver)).map(item => item.id);
  const engine = new Engine({ catalog, dataDir: path.join(__dirname, "data", "reports") }); await engine.init();
  const job = engine.start(input);
  const cancel = () => { if (engine.active) engine.cancel(job.id); };
  process.once("SIGINT", cancel);
  let report;
  try {
    while (true) { report = engine.get(job.id); if (report.finishedAt && !engine.active) break; await delay(100); }
  } finally { process.removeListener("SIGINT", cancel); }
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`服务器：${report.target.host}\n报告：${report.id}\n`);
    for (const result of report.results) console.log(`[${result.status}] ${result.scheme.name}\n${result.summary}\n修复：${result.scheme.remediation.summary}\n`);
    console.log("完整流程、日志、系统修复步骤：使用 --json，或在网页本地历史中打开本报告。");
  }
  const statuses = report.results.map(item => item.status);
  process.exitCode = statuses.includes("risk") ? 1 : statuses.some(item => ["unknown", "cancelled", "needs_input"].includes(item)) ? 2 : statuses.includes("attention") ? 3 : 0;
}
main().catch(error => { console.error(error.message); process.exitCode = 2; });
