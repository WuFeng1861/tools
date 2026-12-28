// 验证平台 Node 模式下的按钮启停桥接与状态显示
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const GAME_DIR = path.resolve('example/game-neon');
const CDP_PORT = 35624;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profileDir = path.join(process.env.TEMP || '/tmp', 'neon-panel-test-' + Date.now());
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--mute-audio',
  'http://127.0.0.1:35556/',
], { stdio: 'ignore' });

let ws, msgId = 0;
const pending = new Map();
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const assert = (cond, msg) => { if (!cond) throw new Error('断言失败: ' + msg); console.log('✓', msg); };

try {
  let targets = [];
  for (let i = 0; i < 50; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); if (targets.some(t => t.type === 'page' && t.url.includes('35556'))) break; } catch {}
    await sleep(150);
  }
  const page = targets.find(t => t.type === 'page' && t.url.includes('35556'));
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      console.log('[PAGE EXC]', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled') {
      console.log('[PAGE LOG]', m.params.args.map(a => a.value).join(' '));
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');

  const evalJs = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

  // 等 gameAPI 和 bridgeManaged 就绪
  for (let i = 0; i < 50; i++) {
    if (await evalJs('!!(window.gameAPI && window.gameAPI.bridgeManaged && window.gameAPI.bridgeConnected)')) break;
    await sleep(200);
  }
  assert(await evalJs('window.gameAPI && gameAPI.bridgeManaged'), '页面识别为平台 Node 后端托管模式');
  console.log('DEBUG state:', await evalJs('JSON.stringify({status:gameAPI.bridgeStatus, conn:gameAPI.bridgeConnected, url:gameAPI.bridgeUrl, err:gameAPI.bridgeError, managed:gameAPI.bridgeManaged, hasResume: !!gameAPI.bridgeResume})'));
  assert(await evalJs('gameAPI.bridgeStatus === "running" && gameAPI.bridgeConnected'), '初始状态：桥接运行中且页面已连接');
  assert(await evalJs('document.getElementById("game-api-panel").textContent.includes("运行中")'), '面板显示「运行中」');

  // 后端状态接口
  const st1 = await (await fetch('http://127.0.0.1:35556/__bridge/status')).json();
  assert(st1.status === 'running' && st1.externalPort === 35600, '后端 /__bridge/status 返回 running，外部端口 35600 正常监听');

  // 点击「详情」展开，再点击「停止桥接」按钮
  await evalJs(`document.querySelector('[data-br="toggle"]').click()`);
  await sleep(100);
  await evalJs(`document.querySelector('[data-br="stop"]').click()`);
  // 检查是否出现「启动中…」（过渡态可能很快完成，不强求捕获，记录一次即可）
  for (let i = 0; i < 40; i++) {
    const s = await evalJs('gameAPI.bridgeStatus');
    if (s === 'stopped') break;
    await sleep(100);
  }
  assert(await evalJs('gameAPI.bridgeStatus === "stopped"'), '点击停止按钮后 bridgeStatus 变为 stopped');
  assert(await evalJs('!gameAPI.bridgeConnected'), '停止后页面断开长轮询连接');
  assert(await evalJs('document.getElementById("game-api-panel").textContent.includes("已停止") && document.getElementById("game-api-panel").textContent.includes("启动桥接")'), '面板显示「已停止」并出现「启动桥接」按钮');

  // 停止后外部脚本调用桥接端口 35600 应该被拒绝
  let rejected = false;
  try {
    const r = await fetch('http://127.0.0.1:35600/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'state' }) });
    rejected = r.status === 503;
  } catch { rejected = true; }
  assert(rejected, '停止桥接后外部脚本请求 35600 被拒绝（桥接确实停了）');

  // 截图（停止状态，展开面板）
  const shot1 = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(GAME_DIR, 'bridge-panel-stopped.png'), Buffer.from(shot1.data, 'base64'));

  // 点击「启动桥接」
  await evalJs(`document.querySelector('[data-br="start"]').click()`);
  for (let i = 0; i < 50; i++) {
    if (await evalJs('gameAPI.bridgeStatus === "running" && gameAPI.bridgeConnected')) break;
    await sleep(100);
  }
  assert(await evalJs('gameAPI.bridgeStatus === "running" && gameAPI.bridgeConnected'), '点击启动按钮后桥接恢复 running 且页面重新连上');

  // 外部脚本通过 35600 发送指令
  const cmdRes = await fetch('http://127.0.0.1:35600/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'startLevel', level: 'endless' }),
  });
  const cmdJson = await cmdRes.json();
  assert(cmdJson.ok && cmdJson.result && cmdJson.result.name === '无尽回廊', `外部脚本 35600 指令恢复可用（已开无尽模式）`);

  await sleep(800);
  const shot2 = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(GAME_DIR, 'bridge-panel-running.png'), Buffer.from(shot2.data, 'base64'));

  console.log('\nALL PANEL TESTS PASSED');
} finally {
  try { ws && ws.close(); } catch {}
  chrome.kill('SIGKILL');
  setTimeout(() => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} process.exit(0); }, 800);
}
