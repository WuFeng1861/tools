#!/usr/bin/env node
"use strict";

const { runCheck } = require("./check");

async function main() {
  const args = process.argv.slice(2), input = {};
  let json = false;
  const flags = { "--host": "host", "--port": "port", "--user": "username", "--timeout": "timeoutSeconds", "--fingerprint": "expectedFingerprint" };
  if (!args.length || args.includes("--help")) {
    console.log("用法：node cli.js --host <IP/域名> --user <已有账号> [--port 22] [--timeout 10] [--fingerprint SHA256:...] [--json]\n最多进行 3 次密码认证，可能触发登录失败告警或账号锁定。\n退出码：0 本次未观察到绕过；1 长密码认证成功；2 无法判断/参数错误；3 短密码异常或长密码部分通过。");
    return;
  }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--json") { json = true; continue; }
    const key = flags[args[i]];
    if (!key || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`未知参数或缺少值：${args[i]}`);
    input[key] = args[++i];
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  let report;
  try { report = await runCheck(input, { signal: controller.signal }); }
  finally { process.removeListener("SIGINT", cancel); }
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`${report.verdict.title}\n${report.verdict.detail}\n目标：${report.target.host}:${report.target.port} / ${report.target.username}\n主机指纹：${report.fingerprint || "未获取"}`);
    for (const item of report.attempts) console.log(`  ${item.bytes} 字节：${item.status} / ${item.detail} (${item.durationMs}ms)`);
    console.log(`\n${report.remediation}\n完整报告：增加 --json 参数。`);
  }
  process.exitCode = report.verdict.exitCode;
}

main().catch(error => { console.error(error.message); process.exitCode = 2; });
