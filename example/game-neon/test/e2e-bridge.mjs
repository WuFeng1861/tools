// E2E 测试：无头 Chrome + 静态服务器 + game-bridge.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
const BRIDGE_PORT = 35612;
const STATIC_PORT = 35613;
const CDP_PORT = 35614;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const staticSrv = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = path.join(GAME_DIR, p);
  if (!f.startsWith(GAME_DIR) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(f));
});
await new Promise(r => staticSrv.listen(STATIC_PORT, '127.0.0.1', r));

const bridge = spawn(process.execPath, [path.join(GAME_DIR, 'game-bridge.mjs'), '--port', String(BRIDGE_PORT)], { stdio: 'pipe' });
bridge.stdout.on('data', d => process.stdout.write('[bridge] ' + d));
bridge.stderr.on('data', d => process.stderr.write('[bridge-err] ' + d));

const profileDir = path.join(process.env.TEMP || '/tmp', 'neon-chrome-test-' + Date.now());
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', '--mute-audio',
  'about:blank',
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getTargets() {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
  return r.json();
}

let ws, msgId = 0;
const pending = new Map();
const exceptions = [];

function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

try {
  // 等桥接和 CDP 就绪
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`); if (r.ok) break; } catch {}
    await sleep(100);
  }
  let targets = [];
  for (let i = 0; i < 50; i++) {
    try { targets = await getTargets(); if (targets.some(t => t.type === 'page')) break; } catch {}
    await sleep(100);
  }
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');

  const gameUrl = `http://127.0.0.1:${STATIC_PORT}/?bridge=http://127.0.0.1:${BRIDGE_PORT}`;
  await cdp('Page.navigate', { url: gameUrl });

  // 等待 gameAPI 与桥接连接
  for (let i = 0; i < 60; i++) {
    const r = await cdp('Runtime.evaluate', { expression: '!!(window.gameAPI && window.gameAPI.bridgeConnected)', returnByValue: true });
    if (r.result.value) break;
    await sleep(200);
  }

  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/command`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };

  const assert = (cond, msg) => { if (!cond) throw new Error('断言失败: ' + msg); console.log('✓', msg); };

  const h = await (await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`)).json();
  assert(h.online, 'health 显示游戏在线');

  // 1. 开始第 1 关
  const start = await post({ action: 'startLevel', level: 0 });
  assert(start.data.ok && start.data.result.levelIdx === 0, 'startLevel 开始第 1 关');

  // 2. 建造 pulse 在 (12, 12)
  const build = await post({ action: 'build', type: 'pulse', gx: 12, gy: 12 });
  assert(build.data.ok && build.data.result.ok, '建造脉冲炮塔成功');
  assert(build.data.result.energy === 130, `建造扣费正确（剩余 ${build.data.result.energy} 能量）`);

  // 3. 非法位置建造应失败（核心格 14,9）
  const badBuild = await post({ action: 'build', type: 'pulse', gx: 14, gy: 9 });
  assert(badBuild.data.result.ok === false, '在核心位置建造被正确拒绝：' + badBuild.data.result.reason);

  // 4. 升级炮塔（升级费用 = 50 * TIER 倍率）
  const up = await post({ action: 'upgrade', gx: 12, gy: 12 });
  assert(up.data.result.ok && up.data.result.tower.lvl === 2, `炮塔升级到 2 级（能量剩 ${up.data.result.energy}）`);

  // 5. 移动与寻路
  const mv = await post({ action: 'move', dir: 'left', durationMs: 300 });
  assert(mv.data.ok, '方向移动指令下发成功');
  await sleep(450);
  const moveTo = await post({ action: 'moveTo', gx: 8, gy: 12, timeoutMs: 15000 });
  assert(moveTo.data.ok && moveTo.data.result.ok, `moveTo 自动寻路到达目标：(${moveTo.data.result.x}, ${moveTo.data.result.y})`);

  // 6. 出售与销毁
  const b2 = await post({ action: 'build', type: 'wall', gx: 10, gy: 12 });
  assert(b2.data.result.ok, '建造阻断墙成功');
  const dest = await post({ action: 'destroy', gx: 10, gy: 12 });
  assert(dest.data.result.ok && dest.data.result.destroyed === '阻断墙', '销毁建筑成功（不返还能量）');
  const sell = await post({ action: 'sell', gx: 12, gy: 12 });
  assert(sell.data.result.ok, '出售脉冲炮塔并返还能量');

  // 7. 批量指令 + 开波 + 倍速 + 快照
  const batch = await post({ actions: [
    { action: 'build', type: 'pulse', gx: 11, gy: 13 },
    { action: 'setSpeed', speed: 2 },
    { action: 'nextWave' },
  ], stopOnError: true });
  assert(batch.data.ok && batch.data.result && batch.data.result.count === 3, '批量指令执行成功（建造+倍速+开波）: ' + JSON.stringify(batch.data).slice(0, 600));

  await sleep(3500);
  const stRes = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/state?grid=1`);
  const st = (await stRes.json()).state;
  assert(st.state === 'playing' && st.speed === 2 && st.wave.state === 'combat' && st.wave.idx === 1, `实时状态正确：wave=${st.wave.idx} speed=${st.speed} 敌人数=${st.counts.enemies} 格阵=${st.grid.length}x${st.grid[0].length}`);

  // 8. 验证失焦/切后台不会自动暂停
  const blurTest = await cdp('Runtime.evaluate', {
    expression: `(function(){ window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('visibilitychange')); return game.state; })()`,
    returnByValue: true,
  });
  assert(blurTest.result.value === 'playing', '切窗口/隐藏标签页不会自动暂停游戏');

  // 截图保存，检查画面与右下角角标
  const shot = await cdp('Page.captureScreenshot', { format: 'png' });
  const shotPath = path.join(GAME_DIR, 'script-control-preview.png');
  fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('✓ 截图已保存:', shotPath);

  assert(exceptions.length === 0, '页面运行期间无未捕获异常' + (exceptions.length ? ': ' + exceptions.join('\n') : ''));

  console.log('\nALL E2E TESTS PASSED');
} finally {
  try { ws && ws.close(); } catch {}
  chrome.kill('SIGKILL');
  bridge.kill('SIGKILL');
  staticSrv.close();
  setTimeout(() => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} process.exit(0); }, 800);
}
