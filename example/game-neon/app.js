'use strict';

/**
 * 霓虹堡垒 —— 小工具平台 Node 后端
 *
 * 平台启动本工具时会在后台 spawn `node app.js`（无黑框窗口），并传入环境变量 TOOL_PORT。
 * 本服务负责：
 *  1. 托管游戏网页（与 iframe 同源，无跨域问题）。
 *  2. 提供桥接服务的启动 / 停止 / 状态查询接口（供网页上的按钮调用）：
 *       POST /__bridge/control   body: { "action": "start" | "stop" }（start 可带 externalPort）
 *       GET  /__bridge/status
 *  3. 内置同一个桥接核心（bridge-core.js），同时挂载在：
 *       - 工具自身端口（TOOL_PORT，页面默认同源连接它）
 *       - 外部固定端口 35600（可选，供外部脚本用固定端口连接；两者共享同一指令队列）
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createBridgeCore } = require('./bridge-core');

const PORT = Number(process.env.TOOL_PORT || 35556);
const HOST = '127.0.0.1';
const ROOT = __dirname;
const DEFAULT_EXTERNAL_PORT = Number(process.env.GAME_BRIDGE_PORT || 35600);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const core = createBridgeCore();

let bridgeStatus = 'stopped';   // stopped | starting | running | error
let bridgeError = '';
let externalServer = null;
let externalPort = null;
let bridgeStartedAt = 0;
let lastExternalError = '';

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    ...extra,
  };
}

function sendJSON(res, code, obj) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(code, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

function isBridgePath(p, method) {
  if (p === '/__bridge' || (p.startsWith('/__bridge/') && p !== '/__bridge/control' && p !== '/__bridge/status')) return true;
  if (['/health', '/state', '/poll', '/report', '/result'].includes(p)) return true;
  if (['/command', '/execute'].includes(p) && method === 'POST') return true;
  return false;
}

// 外部固定端口服务器：共享同一个 core
function startExternalListener(port) {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      if (bridgeStatus !== 'running') {
        if (req.method === 'OPTIONS') { res.writeHead(204, corsHeaders()); res.end(); return; }
        return sendJSON(res, 503, { ok: false, bridgeStopped: true, error: '桥接服务当前未启动，请在游戏网页上点击「启动桥接」' });
      }
      try {
        const handled = await core.handle(req, res);
        if (!handled) sendJSON(res, 404, { ok: false, error: 'Not Found' });
      } catch (e) {
        sendJSON(res, 500, { ok: false, error: e.message || String(e) });
      }
    });
    srv.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        lastExternalError = `外部端口 ${port} 已被占用（可继续使用端口 ${PORT} 连接）`;
        resolve(null);
      } else {
        lastExternalError = `外部端口启动失败: ${err.message}`;
        resolve(null);
      }
    });
    srv.listen(port, '127.0.0.1', () => {
      srv.on('error', () => {});
      resolve(srv);
    });
  });
}

async function startBridge(opts = {}) {
  if (bridgeStatus === 'starting' || bridgeStatus === 'running') return getBridgeStatusInfo();
  bridgeStatus = 'starting';
  bridgeError = '';
  lastExternalError = '';
  const extPort = Number(opts.externalPort || DEFAULT_EXTERNAL_PORT);
  try {
    externalServer = await startExternalListener(extPort);
    externalPort = externalServer ? extPort : null;
    bridgeStartedAt = Date.now();
    bridgeStatus = 'running';
  } catch (e) {
    bridgeStatus = 'error';
    bridgeError = e.message || String(e);
  }
  return getBridgeStatusInfo();
}

async function stopBridge() {
  bridgeStatus = 'starting'; // 停止处理中
  try {
    if (externalServer) {
      const srv = externalServer;
      externalServer = null;
      externalPort = null;
      srv.closeAllConnections && srv.closeAllConnections();
      await new Promise(r => srv.close(() => r()));
    }
    core.stopBridge();
    bridgeStartedAt = 0;
    bridgeStatus = 'stopped';
    bridgeError = '';
  } catch (e) {
    bridgeStatus = 'error';
    bridgeError = e.message || String(e);
  }
  return getBridgeStatusInfo();
}

function getBridgeStatusInfo() {
  const stats = core.getStats();
  return {
    ok: bridgeStatus !== 'error',
    managed: true, // 标识这是由工具 Node 后端托管的桥接（支持页面按钮启停）
    status: bridgeStatus, // stopped / starting / running / error
    error: bridgeError || lastExternalError || '',
    endpoint: externalPort ? `http://127.0.0.1:${externalPort}` : `http://127.0.0.1:${PORT}`,
    internalEndpoint: `http://127.0.0.1:${PORT}`,
    externalPort,
    startedAt: bridgeStartedAt,
    uptimeSec: bridgeStatus === 'running' && bridgeStartedAt ? Math.round((Date.now() - bridgeStartedAt) / 1000) : 0,
    stats,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/__bridge/control' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '').toLowerCase();
      if (action === 'start') return sendJSON(res, 200, await startBridge(body));
      if (action === 'stop') return sendJSON(res, 200, await stopBridge());
      return sendJSON(res, 400, { ok: false, error: '未知操作，应为 start 或 stop' });
    }

    if (p === '/__bridge/status' && req.method === 'GET') {
      return sendJSON(res, 200, getBridgeStatusInfo());
    }

    if (bridgeStatus === 'running' && isBridgePath(p, req.method)) {
      const handled = await core.handle(req, res);
      if (handled) return;
    } else if (bridgeStatus !== 'running' && ['/poll', '/command', '/execute', '/report', '/result'].includes(p)) {
      return sendJSON(res, 200, { ok: false, stopped: true, error: '桥接已停止' });
    }

    // 静态文件托管
    let rel = decodeURIComponent(p);
    if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
    const target = path.resolve(ROOT, '.' + rel);
    if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    fs.readFile(target, (err, buf) => {
      if (err) { res.writeHead(404).end('404 Not Found'); return; }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
  } catch (e) {
    sendJSON(res, 500, { ok: false, error: e.message || String(e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[霓虹堡垒] Node 服务已启动: http://${HOST}:${PORT}`);
  // 默认自动启动桥接；用户可在页面右上角按钮随时停止/启动
  startBridge().then(info => {
    console.log(`[霓虹堡垒] 桥接状态=${info.status} 外部端点=${info.endpoint}`);
  });
});

process.on('SIGTERM', async () => { try { await stopBridge(); } catch {} process.exit(0); });
process.on('SIGINT', async () => { try { await stopBridge(); } catch {} process.exit(0); });
