#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
if (!["win32", "linux"].includes(process.platform)) {
  console.error("此发布脚本支持 Windows 和 Linux；其他系统请使用 npm run tauri build。");
  process.exit(1);
}

// 使用项目内临时目录：避开 Windows 系统 Temp 目录下 esbuild 临时文件被杀毒软件
// 扫描锁定或权限限制导致的 "Access is denied" 偶发失败，打包结束后自动清理。
const TMP_DIR = path.join(ROOT, ".tmp-build");
fs.mkdirSync(TMP_DIR, { recursive: true });

// 直接用 Node 执行本地 CLI，避免 Windows .cmd 和 shell 转义差异。
const cli = require.resolve("@tauri-apps/cli/tauri.js");
const bundles = process.platform === "win32" ? "nsis" : "deb,appimage";
let status = 1;
try {
  const result = spawnSync(process.execPath,
    [cli, "build", "--bundles", bundles, ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: { ...process.env, TMP: TMP_DIR, TEMP: TMP_DIR },
    });
  if (result.error) console.error(result.error.message);
  status = result.status ?? 1;
} finally {
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    // 清理失败不影响构建结果，残留目录下次构建会继续复用
  }
}
process.exit(status);
