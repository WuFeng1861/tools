#!/usr/bin/env node
/**
 * 霓虹堡垒 · 策略库本地面板服务（strategy-panel.mjs）
 *
 * 零依赖本地 HTTP 服务：给 strategy-panel.html 提供实时数据与一键操作接口。
 * 只监听 127.0.0.1，不会暴露到局域网。
 *
 * 用法：
 *   node strategy-panel.mjs            # 启动后访问 http://127.0.0.1:35700
 *   node strategy-panel.mjs --open     # 启动并自动打开浏览器
 *   node strategy-panel.mjs --port 35701
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeVersionKey, describeVersion } from './version-key.mjs';
import {
  loadIndex, saveIndex, findStrategy, deleteStrategy, loadVersionByMeta, STRATEGY_DIR,
} from './strategy-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argVal = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const PORT = Number(argVal('--port', process.env.PANEL_PORT || 35700));
const OPEN = args.includes('--open');
const PANEL_HTML = path.join(__dirname, 'strategy-panel.html');

function readLocalMeta() {
  const p = path.join(__dirname, 'user-tuning.json');
  if (fs.existsSync(p)) {
    try {
      const u = JSON.parse(fs.readFileSync(p, 'utf8'));
      return {
        overrides: u.changes || {}, tierOverrides: u.tierChanges || {}, disabled: u.disabled || {},
        monsters: u.monsters || { overrides: {}, growth: {} },
      };
    } catch { /* ignore */ }
  }
  return { overrides: {}, tierOverrides: {}, disabled: {}, monsters: { overrides: {}, growth: {} } };
}

/** 从游戏页面桥接读取当前实时属性（建筑 + 怪物/成长曲线）；页面未在线时返回 null */
async function fetchLiveMeta() {
  for (const base of ['http://127.0.0.1:35600', 'http://127.0.0.1:35556']) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 800);
      const h = await fetch(base + '/health', { signal: ctrl.signal }).then(r => r.json());
      clearTimeout(timer);
      if (!h || !h.ok || !h.online) continue;
      const code = `(() => {
        const snapshotTowers = {};
        for (const k of Object.keys(TOWERS)) snapshotTowers[k] = JSON.parse(JSON.stringify(TOWERS[k]));
        const disabled = {};
        for (const k of Object.keys(TOWERS)) if (!TowerTuning.isEnabled(k)) disabled[k] = true;
        const monsters = (typeof MonsterTuning !== 'undefined') ? MonsterTuning.exportMeta() : { overrides: {}, growth: {} };
        return {
          towers: snapshotTowers,
          tier: JSON.parse(JSON.stringify(TIER)),
          overrides: JSON.parse(JSON.stringify(TowerTuning.overrides || {})),
          tierOverrides: JSON.parse(JSON.stringify(TowerTuning.tierOverrides || {})),
          disabled,
          enabledMap: Object.fromEntries(Object.keys(TOWERS).map(t => [t, TowerTuning.isEnabled(t)])),
          monsters,
        };
      })()`;
      const c2 = new AbortController();
      const t2 = setTimeout(() => c2.abort(), 2500);
      const r = await fetch(base + '/command', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'exec', code, timeoutMs: 6000 }), signal: c2.signal,
      }).then(r => r.json());
      clearTimeout(t2);
      if (r && r.ok && r.result && r.result.overrides) return { meta: r.result, baseUrl: base };
    } catch { /* 尝试下一个端口 */ }
  }
  return null;
}

/** 当前版本配置：优先取在线游戏页面的实时属性；离线时回退本地 user-tuning.json 快照 */
async function readCurrentMeta() {
  const live = await fetchLiveMeta();
  if (live) return { meta: live.meta, source: 'live', baseUrl: live.baseUrl };
  return { meta: readLocalMeta(), source: 'local' };
}

function tailText(file, maxBytes = 4000) {
  try {
    const stat = fs.statSync(file);
    const start = Math.max(0, stat.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    return { text: buf.toString('utf8'), agoMs: Date.now() - stat.mtimeMs };
  } catch {
    return { text: '', agoMs: null };
  }
}

function parseLiveWave(robotLogText) {
  const lines = robotLogText.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/波次\s+(\d+)\((准备|战斗)\).*?核心\s+(\d+)\/(\d+)\(盾(\d+)\).*?能量\s+(\d+).*?策略\s+(\S+)/);
    if (m) return { wave: Number(m[1]), phase: m[2], coreHp: Number(m[3]), coreMax: Number(m[4]), shield: Number(m[5]), energy: Number(m[6]), strategy: m[7] };
  }
  return null;
}

async function fetchBridge() {
  for (const base of ['http://127.0.0.1:35600', 'http://127.0.0.1:35556']) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 700);
      const h = await fetch(base + '/health', { signal: ctrl.signal }).then(r => r.json());
      clearTimeout(timer);
      if (!h || !h.ok || !h.online) continue;
      let state = null;
      try {
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), 900);
        const st = await fetch(base + '/state?detail=0', { signal: c2.signal }).then(r => r.json());
        clearTimeout(t2);
        const s = st && (st.state || st);
        if (s && s.wave) {
          state = {
            phase: s.state, wave: s.wave.idx, waveState: s.wave.state,
            coreHp: s.core ? s.core.hp : null, coreMax: s.core ? s.core.maxHp : null,
            shield: s.core ? s.core.shield : 0, time: s.time, energy: s.energy,
            bestEndless: s.progress ? s.progress.bestEndless : null,
          };
        }
      } catch { /* state optional */ }
      return { online: true, base, state };
    } catch { /* 尝试下一个端口 */ }
  }
  return { online: false };
}

/** 组装前端所需的全部状态（也用于生成静态快照） */
export async function buildState({ skipBridge = false } = {}) {
  const { meta, source } = await readCurrentMeta();
  const currentVersionKey = computeVersionKey(meta);
  const currentVersionLabel = (source === 'live' ? '实时页面 · ' : '本地快照 · ') + describeVersion(meta);
  const doc = loadVersionByMeta(meta);
  const index = loadIndex();
  const robotLog = tailText(path.join(STRATEGY_DIR, 'robot.log'));
  const evolveLog = tailText(path.join(STRATEGY_DIR, 'evolve.log'));
  const lastLines = (t, n) => t.split(/\r?\n/).filter(Boolean).slice(-n);
  const bridge = skipBridge ? null : await fetchBridge();
  return {
    generatedAt: new Date().toISOString(),
    generatedAtLocal: new Date().toLocaleString('zh-CN', { hour12: false }),
    currentVersionKey,
    currentVersionLabel,
    currentVersionSource: source,
    index,
    doc,
    live: {
      strategy: parseLiveWave(robotLog.text),
      robotLogAgeMs: robotLog.agoMs,
      evolveLogAgeMs: evolveLog.agoMs,
      robotTail: lastLines(robotLog.text, 3),
      evolveTail: lastLines(evolveLog.text, 3),
    },
    bridge,
  };
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 65536) throw new Error('body too large');
  }
  return body ? JSON.parse(body) : {};
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/state') {
    return sendJson(res, 200, await buildState());
  }
  if (req.method === 'POST' && pathname === '/api/use') {
    const { id } = await readBody(req);
    if (!id) return sendJson(res, 400, { ok: false, message: '缺少策略 ID' });
    const found = findStrategy(String(id));
    if (!found) return sendJson(res, 404, { ok: false, message: `未找到策略 "${id}"（可能已被删除或刷新）` });
    const { meta, source } = await readCurrentMeta();
    const curKey = computeVersionKey(meta);
    if (found.versionKey !== curKey) {
      const srcNote = source === 'live' ? '当前在线游戏页面的实时版本' : '本地 user-tuning.json 快照版本（游戏页面未连接桥接）';
      return sendJson(res, 409, { ok: false, message: `该策略属于版本 ${found.versionKey}，${srcNote}为 ${curKey}，不能直接投入实战。请先恢复对应建筑/怪物属性，或使用 migrate 迁移到当前版本。` });
    }
    saveIndex({ mode: 'manual', selectedStrategyId: found.strategy.id, activeVersionKey: found.versionKey });
    return sendJson(res, 200, { ok: true, message: `已指定 [${found.strategy.id}] ${found.strategy.name} 投入实战；运行中的机器人会在几秒内切换并开新局。` });
  }
  if (req.method === 'POST' && pathname === '/api/auto') {
    saveIndex({ mode: 'auto', selectedStrategyId: null });
    return sendJson(res, 200, { ok: true, message: '已切回自动模式：优先实战最佳策略，并自动穿插试打未实战 Top 策略。' });
  }
  if (req.method === 'POST' && pathname === '/api/delete') {
    const { id } = await readBody(req);
    if (!id) return sendJson(res, 400, { ok: false, message: '缺少策略 ID' });
    const found = findStrategy(String(id));
    if (!found) return sendJson(res, 404, { ok: false, message: `未找到策略 "${id}"` });
    const r = deleteStrategy(String(id));
    if (!r.ok) return sendJson(res, 400, { ok: false, message: r.error || '删除失败' });
    const idx = loadIndex();
    let extra = '';
    if (idx.selectedStrategyId === r.deletedId) {
      saveIndex({ mode: 'auto', selectedStrategyId: null });
      extra = '，并已切回自动模式';
    }
    return sendJson(res, 200, { ok: true, message: `已删除策略 [${r.deletedId}]（原位于${r.wasPlayed ? '实战永久档案' : '未实战 Top10'}）${extra}` });
  }
  return sendJson(res, 404, { ok: false, message: '未知接口' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      if (!fs.existsSync(PANEL_HTML)) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('未找到 strategy-panel.html');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(PANEL_HTML));
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { ok: false, message: err && err.message ? err.message : String(err) });
  }
});

const __isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (__isMain) {
  const url = `http://127.0.0.1:${PORT}/`;
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.log(`端口 ${PORT} 已被占用：策略面板可能已经在运行，直接打开 ${url}`);
      if (OPEN) openBrowser(url);
      process.exit(0);
    }
    console.error('策略面板启动失败:', err);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`霓虹堡垒 · 策略面板已启动：${url}`);
    console.log('按 Ctrl+C 停止面板服务（不会影响进化器和机器人）。');
    if (OPEN) openBrowser(url);
  });
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') exec(`cmd /c start "" "${url}"`);
    else if (process.platform === 'darwin') exec(`open "${url}"`);
    else exec(`xdg-open "${url}"`);
  } catch { /* ignore */ }
}
