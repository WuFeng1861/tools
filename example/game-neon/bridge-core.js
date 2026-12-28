'use strict';

/**
 * 霓虹堡垒桥接核心（同时供平台 Node 后端 app.js 与独立脚本 game-bridge.mjs 使用）
 * 可挂载到任意 http.Server 上（handleBridgeRequest(req, res) 返回 true 表示已处理），
 * 也可以独立监听一个端口。
 */
const http = require('node:http');
const crypto = require('node:crypto');

function createBridgeCore() {
  const pollers = new Set();          // 挂起的长轮询 res
  const clientMeta = new Map();      // clientId -> { lastSeenAt, label }
  const waiters = new Map();         // 指令 id -> { resolve, timer }
  let commandQueue = [];
  let latestState = null;
  let latestStateAt = 0;

  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };

  function sendJSON(res, code, data) {
    if (res.writableEnded || res.destroyed) return;
    const body = JSON.stringify(data);
    // 若响应头已提前 flush（长轮询），直接写 body
    if (res.headersSent) {
      res.end(body);
      return;
    }
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...cors });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', chunk => {
        raw += chunk;
        if (raw.length > 10 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); }
      });
      req.on('end', () => {
        if (!raw) return resolve({});
        try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('JSON 解析失败: ' + e.message)); }
      });
      req.on('error', reject);
    });
  }

  function touchClient(clientId) {
    const m = clientMeta.get(clientId) || { firstSeenAt: Date.now() };
    m.lastSeenAt = Date.now();
    clientMeta.set(clientId, m);
  }

  function flushQueue() {
    if (!commandQueue.length || !pollers.size) return;
    const it = pollers.values().next();
    if (it.done) return;
    const item = it.value;
    pollers.delete(item);
    clearTimeout(item.timer);
    const batch = commandQueue.splice(0, commandQueue.length);
    touchClient(item.clientId);
    try {
      sendJSON(item.res, 200, { ok: true, commands: batch });
    } catch (e) {
      commandQueue.unshift(...batch);
    }
  }

  function enqueueCommand(payload, timeoutMs = 30000) {
    const id = crypto.randomBytes(8).toString('hex');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(id);
        commandQueue = commandQueue.filter(c => c.id !== id);
        reject(new Error(`指令执行超时（${timeoutMs}ms）——请确认游戏页面处于打开状态且已连接桥接`));
      }, timeoutMs);
      waiters.set(id, { resolve, timer });
      commandQueue.push({ id, payload, createdAt: Date.now() });
      flushQueue();
    });
  }

  function stopBridge() {
    for (const item of Array.from(pollers)) {
      clearTimeout(item.timer);
      try { sendJSON(item.res, 200, { ok: true, commands: [] }); } catch {}
    }
    pollers.clear();
    for (const [, w] of waiters) {
      clearTimeout(w.timer);
      try { w.resolve({ ok: false, error: '桥接服务已停止' }); } catch {}
    }
    waiters.clear();
    commandQueue = [];
  }

  function getStats() {
    const now = Date.now();
    const activeClients = [];
    for (const [id, m] of clientMeta) {
      if (now - m.lastSeenAt < 15000) activeClients.push(id);
    }
    return {
      activeClients: activeClients.length,
      clientIds: activeClients,
      pollingConnections: pollers.size,
      queuedCommands: commandQueue.length,
      pendingCommands: waiters.size,
      lastStateAgoMs: latestStateAt ? now - latestStateAt : null,
      online: pollers.size > 0 || (now - latestStateAt < 4000),
      summary: latestState ? {
        state: latestState.state,
        levelName: latestState.levelName,
        levelIdx: latestState.levelIdx,
        wave: latestState.wave,
        energy: latestState.energy,
        core: latestState.core,
        towers: latestState.counts ? latestState.counts.towers : undefined,
        enemies: latestState.counts ? latestState.counts.enemies : undefined,
      } : null,
    };
  }

  /**
   * 处理 /__bridge/* 以及兼容的 /health /state /command 等路径。
   * 返回 true 表示已接管并结束请求。
   */
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    let p = url.pathname;
    // 统一去掉 /__bridge 前缀
    if (p === '/__bridge' || p.startsWith('/__bridge/')) p = p.slice('/__bridge'.length) || '/';

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return true;
    }

    if (req.method === 'GET' && (p === '/health' || p === '/')) {
      return sendJSON(res, 200, { ok: true, bridge: 'neon-bastion-bridge', ...getStats() }), true;
    }

    if (req.method === 'GET' && p === '/state') {
      const wantGrid = url.searchParams.get('grid') === '1';
      const detail = url.searchParams.get('detail') !== '0';
      if (pollers.size > 0) {
        try {
          const r = await enqueueCommand({ action: 'snapshot', detail, ...(wantGrid ? { grid: true } : {}) }, 8000);
          return sendJSON(res, 200, { ok: true, online: true, state: r.result }), true;
        } catch { /* 回退到缓存快照 */ }
      }
      if (latestState) return sendJSON(res, 200, { ok: true, online: false, cachedAt: latestStateAt, state: latestState }), true;
      return sendJSON(res, 503, { ok: false, error: '游戏页面尚未连接，请先打开游戏网页' }), true;
    }

    if (req.method === 'POST' && (p === '/command' || p === '/execute')) {
      let body = await readBody(req);
      const timeoutMs = Number(body.timeoutMs || 30000);
      if (body.command && typeof body.command === 'object') body = body.command;
      if (!pollers.size) {
        return sendJSON(res, 503, {
          ok: false,
          error: '游戏页面当前未连接桥接。请保持游戏网页打开且桥接已启动（面板绿灯亮），1~2 秒后自动重连。',
        }), true;
      }
      const result = await enqueueCommand(body, timeoutMs);
      return sendJSON(res, result.ok ? 200 : 400, result), true;
    }

    if (req.method === 'GET' && p === '/poll') {
      const clientId = url.searchParams.get('clientId') || 'anon';
      touchClient(clientId);
      // 立即发送 200 响应头，让客户端长轮询立刻确认桥接在线
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...cors });
      res.flushHeaders && res.flushHeaders();
      const item = { res, clientId, timer: null };
      item.timer = setTimeout(() => {
        const idx = Array.from(pollers).findIndex(x => x === item);
        if (idx >= 0) { pollers.delete(item); sendJSON(res, 200, { ok: true, commands: [] }); }
      }, 25000);
      pollers.add(item);
      res.on('close', () => {
        clearTimeout(item.timer);
        for (const it of Array.from(pollers)) if (it === item) pollers.delete(it);
      });
      flushQueue();
      return true;
    }

    if (req.method === 'POST' && p === '/result') {
      const body = await readBody(req);
      const w = waiters.get(body.id);
      if (w) {
        clearTimeout(w.timer);
        waiters.delete(body.id);
        w.resolve({ ok: body.ok !== false, result: body.result, error: body.error || undefined, state: body.state });
      }
      if (body.state) { latestState = body.state; latestStateAt = Date.now(); }
      return sendJSON(res, 200, { ok: true }), true;
    }

    if (req.method === 'POST' && p === '/report') {
      const body = await readBody(req);
      if (body.state) { latestState = body.state; latestStateAt = Date.now(); }
      return sendJSON(res, 200, { ok: true }), true;
    }

    // 仅接管已知的桥接路径，其他路径返回 false 交给静态托管
    return false;
  }

  return { handle, stopBridge, getStats };
}

/**
 * 启动一个独立监听的桥接服务器（用于「外部独立桥接」或 game-bridge.mjs）。
 * 返回 Promise<{ server, port, close, stats }>，若端口被占用会抛错（code=EADDRINUSE）。
 */
function startStandaloneBridge(port, host = '127.0.0.1') {
  const core = createBridgeCore();
  const server = http.createServer(async (req, res) => {
    try {
      const handled = await core.handle(req, res);
      if (!handled) core && requireSend404(res);
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
      }
    }
  });
  function requireSend404(res) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  }
  return new Promise((resolve, reject) => {
    const onError = (err) => { reject(err); };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      // 监听运行期错误，避免崩溃
      server.on('error', () => {});
      resolve({
        server,
        port: server.address().port,
        stats: core.getStats,
        close: () => new Promise(r => { core.stopBridge(); server.close(() => r()); }),
      });
    });
  });
}

module.exports = { createBridgeCore, startStandaloneBridge };
