#!/usr/bin/env node
/**
 * 霓虹堡垒 —— 独立桥接服务器（不在工具平台里运行时使用）
 *
 * 如果在工具平台中运行「霓虹堡垒」（type=local + app.js），推荐直接用网页上的
 * 「启动桥接 / 停止桥接」按钮，无需运行本脚本。本脚本用于纯静态网页模式。
 *
 * 用法：node game-bridge.mjs [--port 35600] [--host 127.0.0.1]
 */
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startStandaloneBridge } = require('./bridge-core.js');

const args = process.argv.slice(2);
function argVal(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
}
const HOST = argVal('--host', '127.0.0.1');
const PORT = Number(argVal('--port', process.env.GAME_BRIDGE_PORT || 35600));

try {
  const bridge = await startStandaloneBridge(PORT, HOST);
  console.log(`[霓虹堡垒桥接] 已启动: http://${HOST}:${bridge.port}`);
  console.log('  外部脚本发送 POST /command 即可控制游戏');
} catch (err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`[霓虹堡垒桥接] 端口 ${PORT} 已被占用（可能平台内置桥接已在运行）`);
  } else {
    console.error('[霓虹堡垒桥接] 启动失败:', err.message);
  }
  process.exit(1);
}
