'use strict';

// ===================== 外部脚本控制接口（页面 API + 本地 HTTP 桥接客户端） =====================
// 使用方式：
//   1. 浏览器控制台 / Playwright / WebView 注入：window.gameAPI.build('pulse', 12, 7)
//   2. 任意外部脚本（Python / Node / PowerShell / curl）：启动 game-bridge.mjs 后，
//      游戏页面会自动连上桥接服务，脚本向 http://127.0.0.1:35600/command 发送 JSON 指令即可。
(function () {
  const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:35600';

  function cleanNum(n, digits = 1) {
    const p = Math.pow(10, digits);
    return Math.round(Number(n || 0) * p) / p;
  }

  function createGameAPI(game) {
    const api = {
      version: '1.0.0',
      game,
      // 脚本控制期间防止切窗口 / 标签页隐藏触发自动暂停（仍保留自动存档）
      preventAutoPause: true,
      bridgeUrl: DEFAULT_BRIDGE_URL,
      bridgeConnected: false,
      bridgeStatus: 'starting', // stopped / starting / running / error
      bridgeManaged: false,     // 是否由工具平台 Node 后端（app.js）托管（决定能否用按钮直接启停）
      bridgeInfo: null,
      bridgeError: '',
      lastAction: null,
      lastResultAt: 0,
      _moveKeys: [],
      _navToken: 0,
      _navPromise: null,
      _moveTarget: null,

      // ---------------- 查询 / 快照 ----------------
      canPlace(gx, gy, type) {
        if (gx && typeof gx === 'object') { ({ gx, gy, type } = gx); }
        gx = Math.floor(Number(gx)); gy = Math.floor(Number(gy));
        if (type && !TOWERS[type]) return { ok: false, reason: `未知建筑类型: ${type}`, gx, gy };
        const prev = game.buildType;
        if (type) game.buildType = type;
        const v = game.validatePlace(gx, gy);
        game.buildType = prev;
        const def = type ? TOWERS[type] : null;
        let reason = v.reason || '';
        if (v.ok && def) {
          if (!game.level.towers.includes(type)) { v.ok = false; reason = '本关尚未解锁该建筑'; }
          else if (!TowerTuning.isEnabled(type)) { v.ok = false; reason = '该建筑已在设置中禁用'; }
          else if (game.energy < def.cost) { v.ok = false; reason = `能量不足（需要 ${def.cost}）`; }
          else if (game.state !== 'playing') { v.ok = false; reason = `当前状态为 ${game.state}，不在战斗中`; }
        }
        return { ok: v.ok, reason, gx, gy, type: type || null, cost: def ? def.cost : null, energy: game.energy };
      },

      findTower(gx, gy) {
        if (gx !== undefined && gx !== null) {
          const t = game.towerAt(Math.floor(Number(gx)), Math.floor(Number(gy)));
          if (t) return t;
          // 兼容陷阱 / 地面区域
          return game.towers.find(t => !t.dead && t.gx === Math.floor(Number(gx)) && t.gy === Math.floor(Number(gy))) || null;
        }
        return null;
      },

      _towerInfo(t) {
        return {
          type: t.type, name: t.def.name, gx: t.gx, gy: t.gy,
          x: cleanNum(t.cx), y: cleanNum(t.cy),
          lvl: t.lvl, maxLvl: t.maxLvl, hp: Math.ceil(t.hp), maxHp: t.maxHp,
          cooldown: cleanNum(Math.max(0, t.cooldown), 2),
          range: cleanNum(t.stats.range),
          upgradeCost: t.upgradeCost, sellValue: t.sellValue,
          invested: t.invested,
          ...(t.def.trap ? { armed: !!t.armed, fuse: cleanNum(t.fuse, 2), arm: cleanNum(t.arm, 2) } : {}),
          ...(t.def.manual ? { ready: t.cooldown <= 0 } : {}),
        };
      },

      snapshot(opts = {}) {
        const detail = opts.detail !== false; // 默认带完整列表；opts.detail=false 只给统计
        const L = game.level, h = game.hero;
        const towers = game.towers.filter(t => !t.dead);
        const enemies = game.enemies.filter(e => !e.dead);
        const snap = {
          state: game.state,
          levelIdx: game.levelIdx,
          levelName: L ? L.name : null,
          levelSub: L ? L.sub : null,
          isEndless: !!game.isEndless,
          isStress: !!game.isStress,
          time: cleanNum(game.time, 2),
          speed: game.speed,
          autoFire: !!game.autoFire,
          energy: Math.floor(game.energy),
          core: {
            hp: Math.ceil(game.coreHp), maxHp: game.coreMax,
            shield: Math.round(game.coreShieldTotal()),
            gx: game.core.x, gy: game.core.y, w: game.core.w, h: game.core.h,
            x: cleanNum(game.coreCX), y: cleanNum(game.coreCY),
          },
          wave: {
            idx: game.waveIdx,
            total: game.isEndless || game.isStress ? null : (L && L.waves ? L.waves.length : null),
            state: game.waveState,
            prepTimer: cleanNum(Math.max(0, game.prepTimer || 0), 1),
            hasNext: game.state === 'playing' && game.waveState === 'prep' && game.hasNextWave(),
          },
          hero: h ? {
            x: cleanNum(h.x), y: cleanNum(h.y), gx: tileOf(h.x), gy: tileOf(h.y),
            level: h.level, maxLevel: h.maxLevel,
            hp: Math.ceil(h.hp), maxHp: h.maxHp,
            alive: !!h.alive, respawnT: cleanNum(Math.max(0, h.respawnT), 1),
            dashCd: cleanNum(Math.max(0, h.dashCd), 2),
            novaCd: cleanNum(Math.max(0, h.novaCd), 2),
            upgradeCost: h.upgradeCost,
            moveTarget: api._moveTarget ? { ...api._moveTarget } : null,
          } : null,
          stats: { ...game.stats },
          counts: { towers: towers.length, enemies: enemies.length, spawnQueue: (game.spawnQueue || []).length },
          progress: { unlocked: game.progress.unlocked, stars: game.progress.stars.slice(), bestEndless: game.progress.bestEndless || 0 },
          gridInfo: { tile: TILE, cols: COLS, rows: ROWS, viewW: VIEW_W, viewH: VIEW_H },
          portals: (L && L.portals ? L.portals : []).map(p => ({ gx: p.x, gy: p.y, x: tileC(p.x), y: tileC(p.y), side: p.side })),
          levelTowers: (L && L.towers ? L.towers : []).map(t => ({
            type: t, name: TOWERS[t].name, cost: TOWERS[t].cost,
            enabled: TowerTuning.isEnabled(t), desc: towerDesc(t),
          })),
          bridge: { connected: api.bridgeConnected, url: api.bridgeUrl },
        };
        if (detail) {
          snap.towers = towers.map(t => api._towerInfo(t));
          snap.enemies = enemies.map(e => ({
            type: e.type, name: e.def.name, elite: e.elite,
            fly: !!e.fly, age: cleanNum(e.age, 1),
            x: Math.round(e.x), y: Math.round(e.y), gx: tileOf(e.x), gy: tileOf(e.y),
            hp: Math.ceil(e.hp), maxHp: e.maxHp,
            ...(e.def.fuseTime ? { fuseActive: !!e.fuseActive, fuseTimer: cleanNum(e.fuseTimer, 2), fuseDefused: !!e.fuseDefused, fuseDmgTaken: Math.round(e.fuseDmgTaken || 0), fuseNeedDmg: e.fuseNeedDmg || defuseDmgForWave(e.fuseWave) } : {}),
          }));
        }
        if (opts.grid) {
          // grid[y][x]: 0 空地, 1 障碍/核心/建筑, 2 禁建区（传送门内侧等）
          const rows = [];
          for (let y = 0; y < ROWS; y++) {
            const row = [];
            for (let x = 0; x < COLS; x++) row.push(game.grid[y * COLS + x] ? 1 : game.noBuild[y * COLS + x] ? 2 : 0);
            rows.push(row);
          }
          snap.grid = rows;
        }
        return snap;
      },

      help() {
        return {
          pageApi: 'window.gameAPI.<method>(...)',
          http: {
            health: 'GET http://127.0.0.1:35600/health',
            state: 'GET http://127.0.0.1:35600/state （支持 ?grid=1&detail=0）',
            command: 'POST http://127.0.0.1:35600/command  body: { "action": "...", ...参数 } 或 { "actions": [...], "stopOnError": true }',
          },
          actions: {
            startLevel: { level: '0~5 关卡索引, 或 "endless" 无尽, "stress" 压力测试' },
            restoreRun: {}, toMenu: {}, save: {}, restore: {},
            move: { dir: '"up"|"down"|"left"|"right" 或 dx,dy 或 keys:["w","d"]', durationMs: '按住毫秒数，默认 300；0 表示持续移动直到 stopMove' },
            moveTo: { x: '像素坐标（或传 gx,gy 瓦片坐标）', dash: '是否自动冲刺加速', wait: 'true 则等待到达后再返回（可选 timeoutMs）' },
            stopMove: {}, dash: {}, nova: {},
            shoot: { x: '目标像素 x', y: '目标像素 y', durationMs: '按住左键射击毫秒数，默认 200' },
            aimAt: { x: 0, y: 0 }, setAutoFire: { enabled: true }, toggleAutoFire: {},
            build: { type: 'pulse/tesla/...', gx: 12, gy: 7, note: '也可传 positions: [{gx,gy},...] 批量建造' },
            canPlace: { gx: 12, gy: 7, type: 'pulse' },
            upgrade: { gx: 12, gy: 7, note: '也可传 count 连续升级多次' },
            sell: { gx: 12, gy: 7, note: '出售并返还 70% 能量' },
            destroy: { gx: 12, gy: 7, refund: '默认 0（直接销毁无返还）；refund:"sell" 等价于出售' },
            upgradeHero: {}, repairCore: {}, nextWave: {},
            fireExecute: { gx: '处决者所在 gx', gy: '处决者 gy', x: '打击像素 x', y: '打击像素 y' },
            pause: { paused: 'true 暂停 / false 继续（不传则切换）' },
            setSpeed: { speed: '1 / 2 / 3 / 4 ... 倍速整数' },
            press: { key: 'w/a/s/d/space/e/q/p/f/n/h/r/u/x/escape...', ctrlKey: false },
            key: { key: 'w', down: true },
            select: { gx: 12, gy: 7 },
            setBuildType: { type: 'pulse 或 null' },
            batch: { actions: [{ action: 'build', type: 'pulse', gx: 1, gy: 1 }], stopOnError: false },
            wait: { seconds: 1.5 },
            exec: { code: '任意 JS 表达式，作用域内可直接用 game 与 api，例如 game.energy' },
          },
        };
      },

      // ---------------- 关卡控制 ----------------
      startLevel(level = 0) {
        if (level && typeof level === 'object') level = level.level !== undefined ? level.level : 0;
        let idx = level;
        if (typeof idx === 'string' && idx !== 'endless' && idx !== 'stress') idx = Number(idx);
        if (idx !== 'endless' && idx !== 'stress') {
          if (!Number.isInteger(idx) || idx < 0 || idx >= LEVELS.length) throw new Error(`无效关卡: ${level}（应为 0~${LEVELS.length - 1} 或 "endless"）`);
        }
        api.stopMove();
        game.startLevel(idx);
        return { started: true, levelIdx: game.levelIdx, name: game.level.name };
      },
      restoreRun() {
        const ok = game.restoreRun();
        if (!ok) throw new Error('没有可恢复的存档');
        return { restored: true };
      },
      restore() { return api.restoreRun(); },
      toMenu() { api.stopMove(); game.toMenu(); return { state: game.state }; },
      save() { const ok = game.saveRun(true); return { saved: ok }; },

      // ---------------- 英雄移动 / 战斗 ----------------
      _setMoveKeys(keys) {
        for (const k of api._moveKeys) game.keys[k] = false;
        api._moveKeys = Array.from(new Set(keys.map(k => String(k).toLowerCase())));
        for (const k of api._moveKeys) game.keys[k] = true;
      },
      _stopNav() {
        api._navToken++;
        api._moveTarget = null;
        api._setMoveKeys([]);
      },
      stopMove() { api._stopNav(); return { stopped: true }; },

      move(opts = {}) {
        if (typeof opts === 'string') opts = { dir: opts };
        api._stopNav();
        let keys = [];
        if (Array.isArray(opts.keys)) keys = opts.keys;
        else if (opts.dir) {
          const map = { up: 'w', down: 's', left: 'a', right: 'd', w: 'w', s: 's', a: 'a', d: 'd' };
          for (const part of String(opts.dir).split(/[+, ]+/)) if (map[part.toLowerCase()]) keys.push(map[part.toLowerCase()]);
        } else {
          const dx = Number(opts.dx || 0), dy = Number(opts.dy || 0);
          if (dx < -0.2) keys.push('a'); else if (dx > 0.2) keys.push('d');
          if (dy < -0.2) keys.push('w'); else if (dy > 0.2) keys.push('s');
        }
        api._setMoveKeys(keys);
        const durationMs = opts.durationMs !== undefined ? Number(opts.durationMs) : 300;
        if (durationMs > 0) {
          setTimeout(() => { api._setMoveKeys([]); }, durationMs);
        }
        return { moving: keys, durationMs, x: cleanNum(game.hero.x), y: cleanNum(game.hero.y) };
      },

      // 自动寻路到目标点（避开建筑与障碍）；wait=true 时等待抵达（或超时）后返回
      moveTo(opts, y, extra) {
        if (typeof opts !== 'object' || opts === null) opts = { ...(extra || {}), x: opts, y };
        api._stopNav();
        if (game.state !== 'playing') throw new Error(`当前状态 ${game.state} 无法移动`);
        const targetX = opts.gx !== undefined ? tileC(Math.floor(opts.gx)) : Number(opts.x);
        const targetY = opts.gy !== undefined ? tileC(Math.floor(opts.gy)) : Number(opts.y);
        if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) throw new Error('moveTo 需要 x,y 像素坐标或 gx,gy 瓦片坐标');
        const tolerance = Number(opts.tolerance || 16);
        const token = ++api._navToken;
        api._moveTarget = { x: cleanNum(targetX), y: cleanNum(targetY) };

        // 基于格子 BFS 寻路，绕过塔与障碍
        const h = game.hero;
        const sx = clamp(tileOf(h.x), 0, COLS - 1), sy = clamp(tileOf(h.y), 0, ROWS - 1);
        const tx = clamp(tileOf(targetX), 0, COLS - 1), ty = clamp(tileOf(targetY), 0, ROWS - 1);
        const prev = new Int32Array(COLS * ROWS).fill(-1);
        const q = [sy * COLS + sx];
        prev[q[0]] = q[0];
        for (let head = 0; head < q.length; head++) {
          const cur = q[head];
          if (cur === ty * COLS + tx) break;
          const cx = cur % COLS, cy = (cur / COLS) | 0;
          for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
            if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
            const ni = ny * COLS + nx;
            if (prev[ni] !== -1) continue;
            if (ni !== ty * COLS + tx && game.grid[ni] !== 0) continue;
            prev[ni] = cur; q.push(ni);
          }
        }
        const waypoints = [];
        let end = prev[ty * COLS + tx] !== -1 ? ty * COLS + tx : (sy * COLS + sx);
        while (end !== sy * COLS + sx) {
          waypoints.push({ x: tileC(end % COLS), y: tileC(((end / COLS) | 0)) });
          end = prev[end];
        }
        waypoints.reverse();
        waypoints.push({ x: targetX, y: targetY });
        let wpIdx = 0;
        let dashCooldown = 0;

        const step = () => {
          if (token !== api._navToken) return false;
          if (!game.hero.alive || game.state !== 'playing') { api._setMoveKeys([]); return false; }
          const hx = game.hero.x, hy = game.hero.y;
          while (wpIdx < waypoints.length && dist(hx, hy, waypoints[wpIdx].x, waypoints[wpIdx].y) < Math.max(18, tolerance)) wpIdx++;
          if (dist(hx, hy, targetX, targetY) <= tolerance || wpIdx >= waypoints.length) {
            api._setMoveKeys([]); api._moveTarget = null;
            return true;
          }
          const wp = waypoints[wpIdx];
          const dx = wp.x - hx, dy = wp.y - hy;
          const keys = [];
          if (dx > 10) keys.push('d'); else if (dx < -10) keys.push('a');
          if (dy > 10) keys.push('s'); else if (dy < -10) keys.push('w');
          api._setMoveKeys(keys);
          dashCooldown -= 0.1;
          if (opts.dash !== false && game.hero.dashCd <= 0 && dashCooldown <= 0 && dist(hx, hy, targetX, targetY) > 120) {
            game.pressed.add('dash');
            dashCooldown = 2.6;
          }
          return false;
        };

        const promise = new Promise(resolve => {
          const started = Date.now();
          const timeoutMs = Number(opts.timeoutMs || 20000);
          const tick = () => {
            if (token !== api._navToken) return resolve({ ok: false, cancelled: true, x: cleanNum(game.hero.x), y: cleanNum(game.hero.y) });
            const done = step();
            if (done || Date.now() - started > timeoutMs) {
              if (done) api._setMoveKeys([]);
              api._moveTarget = null;
              return resolve({
                ok: done, timeout: !done && token === api._navToken,
                x: cleanNum(game.hero.x), y: cleanNum(game.hero.y),
                gx: tileOf(game.hero.x), gy: tileOf(game.hero.y),
              });
            }
            setTimeout(tick, 100);
          };
          tick();
        });
        api._navPromise = promise;
        if (opts.wait === false) return { ok: true, started: true, target: { x: targetX, y: targetY } };
        return promise;
      },

      dash(opts = {}) {
        if (opts && (opts.dx !== undefined || opts.dir)) {
          api.move({ ...opts, durationMs: 0 });
          game.pressed.add('dash');
          setTimeout(() => api._setMoveKeys([]), 120);
        } else game.pressed.add('dash');
        return { dashQueued: true, dashCd: cleanNum(game.hero.dashCd, 2) };
      },
      nova() {
        if (!game.hero.alive || game.hero.novaCd > 0) return { ok: false, reason: game.hero.alive ? '新星冷却中' : '英雄阵亡中', novaCd: cleanNum(game.hero.novaCd, 2) };
        game.pressed.add('nova');
        return { ok: true };
      },
      aimAt(x, y) {
        if (x && typeof x === 'object') { y = x.y; x = x.x; }
        game.mouse.x = Number(x); game.mouse.y = Number(y); game.mouse.inside = true;
        game.hero.aim = Math.atan2(game.mouse.y - game.hero.y, game.mouse.x - game.hero.x);
        return { aim: game.hero.aim };
      },
      shoot(opts = {}) {
        if (typeof opts !== 'object') opts = {};
        api.aimAt(opts.x !== undefined ? opts.x : game.mouse.x, opts.y !== undefined ? opts.y : game.mouse.y);
        const durationMs = opts.durationMs !== undefined ? Number(opts.durationMs) : 200;
        game.mouse.down = true;
        const autoWas = game.autoFire;
        if (durationMs > 0) setTimeout(() => { game.mouse.down = false; game.autoFire = autoWas; }, durationMs);
        return { shooting: true, durationMs };
      },
      setAutoFire(enabled) {
        if (enabled && typeof enabled === 'object') enabled = enabled.enabled;
        enabled = enabled === undefined ? true : !!enabled;
        if (!!game.autoFire !== enabled) game.toggleAutoFire();
        return { autoFire: game.autoFire };
      },
      toggleAutoFire() { game.toggleAutoFire(); return { autoFire: game.autoFire }; },

      // ---------------- 建造 / 升级 / 销毁 ----------------
      canPlaceMany(positions, type) {
        return positions.map(p => api.canPlace(p.gx, p.gy, type || p.type));
      },

      build(opts, gx, gy) {
        if (typeof opts === 'string') opts = { type: opts, gx, gy };
        const type = opts.type;
        if (!TOWERS[type]) throw new Error(`未知建筑类型 "${type}"，可选：${Object.keys(TOWERS).join(', ')}`);
        if (opts.positions && Array.isArray(opts.positions)) {
          const results = opts.positions.map(p => api.build({ type, gx: p.gx !== undefined ? p.gx : p[0], gy: p.gy !== undefined ? p.gy : p[1] }));
          return { built: results.filter(r => r.ok).length, total: results.length, results };
        }
        gx = Math.floor(Number(opts.gx)); gy = Math.floor(Number(opts.gy));
        const check = api.canPlace(gx, gy, type);
        if (!check.ok) return { ok: false, reason: check.reason, type, gx, gy };
        game.buildType = type;
        const ok = game.placeTower(gx, gy);
        game.setBuildType(null);
        const t = game.towerAt(gx, gy) || game.towers.find(t => !t.dead && t.gx === gx && t.gy === gy);
        return { ok, type, gx, gy, tower: t ? api._towerInfo(t) : null, energy: game.energy, reason: ok ? '' : '建造失败' };
      },

      upgrade(opts, gy, count) {
        if (typeof opts !== 'object') opts = { gx: opts, gy, count };
        let n = Math.max(1, Math.floor(Number(opts.count || 1)));
        const results = [];
        let t = api.findTower(opts.gx, opts.gy);
        if (!t) return { ok: false, upgraded: 0, results: [{ ok: false, reason: `在 (${opts.gx}, ${opts.gy}) 没有找到建筑` }], tower: null, reason: `在 (${opts.gx}, ${opts.gy}) 没有找到建筑`, energy: game.energy };
        for (let i = 0; i < n; i++) {
          t = api.findTower(opts.gx, opts.gy);
          if (!t || t.dead) { results.push({ ok: false, reason: '建筑已不存在' }); break; }
          const cost = t.upgradeCost;
          if (cost === null) { results.push({ ok: false, reason: '已是最高等级', lvl: t.lvl }); break; }
          if (game.energy < cost) { results.push({ ok: false, reason: `能量不足（需要 ${cost}）`, lvl: t.lvl }); break; }
          const prevSel = game.selected, prevState = game.state, prevLvl = t.lvl;
          game.selected = t;
          if (game.state !== 'playing') game.state = 'playing';
          game.upgradeSelected();
          game.state = prevState;
          game.select(prevSel);
          results.push({ ok: t.lvl > prevLvl, cost, lvl: t.lvl });
        }
        const cur = api.findTower(opts.gx, opts.gy);
        return { upgraded: results.filter(r => r.ok).length, ok: results.some(r => r.ok), results, tower: cur ? api._towerInfo(cur) : null, energy: game.energy };
      },

      sell(gx, gy) {
        if (typeof gx === 'object') { gy = gx.gy; gx = gx.gx; }
        const t = api.findTower(gx, gy);
        if (!t) return { ok: false, reason: `在 (${gx}, ${gy}) 没有找到建筑（可能已被出售/摧毁/引爆）`, gx, gy, energy: game.energy };
        const prevSel = game.selected, prevState = game.state;
        game.selected = t;
        if (game.state !== 'playing') game.state = 'playing';
        const before = t.sellValue;
        game.sellSelected();
        game.state = prevState;
        if (prevSel !== t) game.select(prevSel);
        return { ok: true, sold: t.def.name, refund: before, energy: game.energy };
      },

      destroy(opts, gy) {
        if (typeof opts !== 'object' || opts === null) opts = { gx: opts, gy };
        if (opts.refund === 'sell' || opts.mode === 'sell') return api.sell(opts.gx, opts.gy);
        const t = api.findTower(opts.gx, opts.gy);
        if (!t) return { ok: false, reason: `在 (${opts.gx}, ${opts.gy}) 没有找到建筑`, energy: game.energy };
        const ratio = Number(opts.refund || 0);
        const refund = Math.round(t.invested * ratio);
        if (refund > 0) game.energy += refund;
        game.removeTower(t, false);
        game.renderer.rebuildStatic(game);
        return { ok: true, destroyed: t.def.name, refund, energy: game.energy };
      },

      upgradeHero() {
        const h = game.hero, cost = h.upgradeCost;
        if (cost === null) return { ok: false, reason: '英雄已达最高等级', level: h.level };
        if (game.energy < cost) return { ok: false, reason: `能量不足（需要 ${cost}）`, level: h.level };
        game.upgradeHero();
        return { ok: true, level: h.level, cost, energy: game.energy };
      },
      repairCore() {
        const before = game.coreHp, cost = game.repairCost();
        game.repairCore();
        return { ok: game.coreHp > before, before: Math.ceil(before), hp: Math.ceil(game.coreHp), maxHp: game.coreMax, cost };
      },
      nextWave() {
        if (game.waveState !== 'prep') return { ok: false, reason: '当前不在准备阶段' };
        game.callNextWave();
        return { ok: game.waveState === 'combat', waveIdx: game.waveIdx, waveState: game.waveState };
      },
      fireExecute(opts, x, y) {
        if (typeof opts !== 'object') opts = { gx: opts, gy: x, x: y };
        const t = api.findTower(opts.gx, opts.gy);
        if (!t || !t.def.manual) return { ok: false, reason: t ? '指定位置不是处决者塔' : `处决者 (${opts.gx},${opts.gy}) 已不存在` };
        const tx = opts.x !== undefined ? Number(opts.x) : tileC(opts.targetGx);
        const ty = opts.y !== undefined ? Number(opts.y) : tileC(opts.targetGy);
        const ok = game.fireExecute(t, tx, ty);
        return { ok, cooldown: cleanNum(t.cooldown, 1), x: tx, y: ty };
      },

      // ---------------- 系统 / 输入 ----------------
      pause(paused) {
        if (typeof paused === 'object') paused = paused.paused;
        if (paused === undefined) game.togglePause();
        else if (paused && game.state === 'playing') game.togglePause();
        else if (!paused && game.state === 'paused') game.togglePause();
        return { state: game.state };
      },
      setSpeed(speed) {
        if (typeof speed === 'object') speed = speed.speed;
        speed = Math.max(1, Math.min(10, Math.floor(Number(speed) || 1)));
        game.speed = speed;
        // 记录脚本最后一次设置的倍速，便于 UI / 玩家手动切换时识别
        game._scriptSpeed = speed;
        UI.updateButtons(game);
        return { speed: game.speed };
      },
      press(opts) {
        if (typeof opts === 'string') opts = { key: opts };
        const k = String(opts.key || '').toLowerCase();
        const map = { space: ' ', esc: 'escape', ctrl: 'control' };
        const key = map[k] || k;
        game.onKey(key, { ctrlKey: !!opts.ctrlKey, metaKey: !!opts.metaKey, altKey: !!opts.altKey });
        return { pressed: key };
      },
      key(opts) {
        if (typeof opts === 'object' && opts) {
          const k = String(opts.key || '').toLowerCase();
          game.keys[k] = opts.down !== false;
          if (opts.down !== false && [' ', 'shift'].includes(k)) game.pressed.add('dash');
          return { key: k, down: game.keys[k] };
        }
        return { ok: false };
      },
      select(opts, gy) {
        if (typeof opts !== 'object') opts = { gx: opts, gy };
        if (opts.gx === undefined || opts.gx === null) { game.select(null); return { selected: null }; }
        const t = api.findTower(opts.gx, opts.gy);
        game.select(t);
        return { selected: t ? api._towerInfo(t) : null };
      },
      setBuildType(type) {
        if (typeof type === 'object' && type) type = type.type;
        game.setBuildType(type || null);
        return { buildType: game.buildType };
      },

      // ---------------- 批量 / 延时 / 自定义执行 ----------------
      async batch(opts) {
        const list = (opts && opts.actions) || (Array.isArray(opts) ? opts : null);
        if (!Array.isArray(list)) throw new Error('batch 需要 actions 数组');
        const stopOnError = !!(opts && opts.stopOnError);
        const results = [];
        for (const item of list) {
          let r;
          try {
            r = await api.execute(item);
          } catch (err) {
            r = { ok: false, error: err && err.message ? err.message : String(err), action: item && (item.action || item.cmd) };
          }
          results.push(r);
          if (stopOnError && r && (r.ok === false || r.error)) break;
        }
        return { count: results.length, results };
      },
      wait(seconds) {
        if (seconds && typeof seconds === 'object') seconds = seconds.seconds;
        const ms = Math.max(0, Math.min(60000, Number(seconds || 1) * 1000));
        return new Promise(resolve => setTimeout(() => resolve({ waitedMs: Math.round(ms) }), ms));
      },
      exec(opts) {
        const code = typeof opts === 'string' ? opts : opts.code;
        if (!code) throw new Error('exec 需要 code 字符串');
        const fn = new Function('game', 'api', 'TOWERS', 'ENEMIES', 'LEVELS', `"use strict"; return (${code});`);
        return fn(game, api, TOWERS, ENEMIES, LEVELS);
      },

      // 统一指令入口：HTTP 桥接与 batch 都走这里
      async execute(payload) {
        const cmd = typeof payload === 'string' ? { action: payload } : (payload || {});
        if (Array.isArray(cmd.actions) && !cmd.action) return api.batch({ actions: cmd.actions, stopOnError: cmd.stopOnError });
        const action = String(cmd.action || cmd.cmd || '').trim();
        if (!action) throw new Error('缺少 action 字段');
        const method = action === 'snapshot' || action === 'state' ? 'snapshot'
          : action === 'demolish' ? 'destroy'
          : action === 'start' ? 'startLevel'
          : action === 'buildTower' ? 'build'
          : action === 'upgradeTower' ? 'upgrade'
          : action;
        if (typeof api[method] !== 'function' || method.startsWith('_')) {
          throw new Error(`未知指令 "${action}"，可用 gameAPI.help() 查看全部指令`);
        }
        // 汇总除 action 外的参数；位置参数 (type, gx, gy) 也支持
        const args = cmd.args && Array.isArray(cmd.args) ? cmd.args : null;
        let result;
        if (args) result = api[method](...args);
        else if (method === 'build' && cmd.gx !== undefined) result = api.build(cmd, cmd.gx, cmd.gy);
        else result = api[method](cmd);
        result = await Promise.resolve(result);
        api.lastAction = { action, ok: !(result && result.ok === false), at: Date.now() };
        api.lastResultAt = performance.now();
        if (api._badge) api._renderBadge();
        return result;
      },
    };

    // ---------------- 页面桥接状态与控制面板 ----------------
    const panel = document.createElement('div');
    panel.id = 'game-api-panel';
    panel.style.cssText = [
      'position:fixed', 'right:10px', 'bottom:76px', 'z-index:99999',
      'font:12px/1.45 "Microsoft YaHei",Consolas,monospace', 'color:#cfe9ff',
      'background:rgba(8,14,34,.92)', 'border:1px solid rgba(25,227,255,.35)',
      'border-radius:9px', 'padding:8px 10px', 'pointer-events:auto',
      'box-shadow:0 4px 20px rgba(0,0,0,.45)', 'width:286px', 'user-select:none',
      'backdrop-filter:blur(6px)',
    ].join(';');
    document.body.appendChild(panel);
    api._badge = panel;
    api._panelCollapsed = true;
    api._busyBridge = false;

    const STATUS_STYLE = {
      stopped:  { text: '已停止',   color: '#9aa8bf', bg: 'rgba(154,168,191,.14)' },
      starting: { text: '启动中…',  color: '#ffe74a', bg: 'rgba(255,231,74,.15)' },
      running:  { text: '运行中',   color: '#39ffa0', bg: 'rgba(57,255,160,.15)' },
      error:    { text: '异常',     color: '#ff3b6b', bg: 'rgba(255,59,107,.16)' },
    };

    api.startBridge = async () => {
      if (api._busyBridge) return api.bridgeInfo;
      api._busyBridge = true;
      api.bridgeStatus = 'starting';
      api.bridgeError = '';
      api._renderBadge();
      try {
        if (api.bridgeManaged) {
          const res = await fetch('/__bridge/control', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }),
          });
          const info = await res.json();
          api.bridgeInfo = info;
          api.bridgeStatus = info.status || (info.ok ? 'running' : 'error');
          if (info.endpoint) api.bridgeUrl = info.endpoint;
          if (api.bridgeStatus !== 'running') api.bridgeError = info.error || '';
          api.bridgeResume && api.bridgeResume();
        } else {
          // 非托管模式（纯静态网页）：仅连接外部独立桥接
          await api.probeExternalBridge();
          if (!api.bridgeConnected) throw new Error('外部桥接未运行：请双击 start-script-mode.bat 启动 game-bridge.mjs');
          api.bridgeStatus = 'running';
          api.bridgeResume && api.bridgeResume();
        }
      } catch (e) {
        api.bridgeStatus = api.bridgeManaged ? 'running' : 'error';
        api.bridgeError = e.message || String(e);
      } finally {
        api._busyBridge = false;
        api._renderBadge();
      }
      return api.bridgeInfo;
    };

    api.stopBridge = async () => {
      if (api._busyBridge) return api.bridgeInfo;
      api._busyBridge = true;
      api.bridgeStatus = 'starting';
      api._renderBadge();
      try {
        if (api.bridgeManaged) {
          const res = await fetch('/__bridge/control', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stop' }),
          });
          const info = await res.json();
          api.bridgeInfo = info;
          api.bridgeStatus = info.status || 'stopped';
        } else {
          api.bridgeStatus = 'stopped';
        }
      } catch (e) {
        api.bridgeStatus = 'error';
        api.bridgeError = e.message || String(e);
      } finally {
        api.bridgeConnected = false;
        api._busyBridge = false;
        api._renderBadge();
      }
      return api.bridgeInfo;
    };

    api.probeExternalBridge = async () => {
      try {
        const r = await fetch(`${api.bridgeUrl}/health`, { signal: AbortSignal.timeout(1500) });
        const j = await r.json();
        return !!(j && j.ok);
      } catch { return false; }
    };

    api._refreshBridgeStatus = async () => {
      // 1. 优先检测同源工具后端（app.js）
      try {
        const r = await fetch('/__bridge/status', { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const info = await r.json();
          if (info && info.managed) {
            api.bridgeManaged = true;
            api.bridgeInfo = info;
            api.bridgeStatus = info.status;
            api.bridgeError = info.status === 'running' ? (info.externalPort ? '' : info.error || '') : (info.error || '');
            // 默认使用工具同源端口（稳定可靠），外部脚本可用 info.endpoint
            api.bridgeUrl = location.origin;
            if (info.status === 'running') {
              api.bridgeResume && api.bridgeResume();
            } else {
              api.bridgeConnected = false;
              api.bridgeStopPolling && api.bridgeStopPolling();
            }
            api._renderBadge();
            return;
          }
        }
      } catch { /* 纯静态模式 */ }

      // 2. 回退到外部独立桥接（35600 或自定义 bridgeUrl）
      api.bridgeManaged = false;
      api.bridgeUrl = (api._fixedBridgeUrl || api.bridgeUrl || DEFAULT_BRIDGE_URL).replace(/\/+$/, '');
      const alive = await api.probeExternalBridge();
      if (alive) {
        if (api.bridgeStatus !== 'stopped' || api._neverPolled) {
          api.bridgeStatus = 'running';
          api.bridgeResume && api.bridgeResume();
        }
      } else if (api.bridgeStatus !== 'stopped') {
        api.bridgeStatus = 'stopped';
        api.bridgeConnected = false;
      }
      api._renderBadge();
    };

    let collapsed = true;
    panel.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-br]');
      if (btn) {
        const act = btn.getAttribute('data-br');
        if (act === 'start') api.startBridge();
        else if (act === 'stop') api.stopBridge();
        else if (act === 'toggle') { api._panelCollapsed = !api._panelCollapsed; api._renderBadge(); }
        else if (act === 'copy') {
          navigator.clipboard && navigator.clipboard.writeText(api.bridgeUrl).then(() => {
            const b = btn; const old = b.textContent; b.textContent = '已复制'; setTimeout(() => { b.textContent = old; }, 1200);
          });
        }
        return;
      }
      if (ev.target === panel || ev.target.id === 'api-br-head' || ev.target.id === 'api-br-title') {
        api._panelCollapsed = !api._panelCollapsed;
        api._renderBadge();
      }
    });
    panel.title = '桥接服务控制与状态面板（点击标题折叠/展开）';
    api._renderBadge = () => {
      const st = STATUS_STYLE[api.bridgeStatus] || STATUS_STYLE.stopped;
      const action = api.lastAction ? `${api.lastAction.action} ${api.lastAction.ok ? '✓' : '✗'}` : '';
      const info = api.bridgeInfo;
      const clients = info && info.stats ? info.stats.activeClients : null;
      const showExpanded = api._panelCollapsed !== undefined ? !api._panelCollapsed : !collapsed;

      let html = `<div id="api-br-head" style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;gap:8px">`
        + `<span id="api-br-title" style="font-weight:600"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${st.color};margin-right:6px;box-shadow:0 0 8px ${st.color}"></span>桥接服务：<span style="color:${st.color}">${st.text}</span>${api.bridgeManaged ? '' : '<span style="opacity:.6;font-size:11px">(外部)</span>'}</span>`
        + `<button data-br="toggle" style="background:none;border:1px solid rgba(255,255,255,.2);color:#cfe9ff;border-radius:4px;cursor:pointer;font-size:11px;padding:0 5px">${showExpanded ? '收起' : '详情'}</button>`
        + `</div>`;

      if (showExpanded) {
        html += `<div style="margin-top:6px;font-size:11px;opacity:.88;word-break:break-all">`
          + `<div>连接地址: <span style="color:#19e3ff">${api.bridgeUrl}</span></div>`
          + (info && info.endpoint && info.endpoint !== api.bridgeUrl && !info.internalEndpoint?.endsWith(':35600') ? `<div style="opacity:.75">固定外部端口: ${info.endpoint}</div>` : '')
          + `<div>运行模式: ${api.bridgeManaged ? '平台 Node 后端托管（随工具启停）' : '外部独立桥接'}</div>`
          + (api.bridgeStatus === 'running' ? `<div>页面连接: ${api.bridgeConnected ? '已连接' : '重连中…'}${clients !== null ? ` · 客户端: ${clients}` : ''}</div>` : '')
          + (action ? `<div style="color:#39ffa0">最近指令: ${action}</div>` : '')
          + (api.bridgeError ? `<div style="color:#ffe74a">${api.bridgeError}</div>` : '')
          + `</div>`;
      }

      html += `<div style="display:flex;gap:6px;margin-top:7px">`;
      const disabled = api._busyBridge || api.bridgeStatus === 'starting' ? 'disabled' : '';
      if (api.bridgeStatus === 'running') {
        html += `<button data-br="stop" ${disabled} style="flex:1;background:rgba(255,59,107,.16);border:1px solid rgba(255,59,107,.5);color:#ff6b8d;border-radius:5px;padding:3px 8px;cursor:pointer;font-size:12px">${api._busyBridge ? '处理中…' : '停止桥接'}</button>`;
      } else {
        html += `<button data-br="start" ${disabled} style="flex:1;background:rgba(57,255,160,.16);border:1px solid rgba(57,255,160,.5);color:#39ffa0;border-radius:5px;padding:3px 8px;cursor:pointer;font-size:12px">${api.bridgeStatus === 'starting' ? '启动中…' : '启动桥接'}</button>`;
      }
      html += `<button data-br="copy" style="background:rgba(25,227,255,.1);border:1px solid rgba(25,227,255,.35);color:#19e3ff;border-radius:5px;padding:3px 7px;cursor:pointer;font-size:11px">复制地址</button>`;
      html += `</div>`;
      panel.innerHTML = html;
    };
    api._renderBadge();
    setInterval(() => { api._refreshBridgeStatus(); }, 2000);

    return api;
  }

  // ===================== HTTP 桥接客户端（长轮询拉取指令） =====================
  function initBridgeClient(api) {
    const params = new URLSearchParams(location.search);
    const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

    // 优先同源（平台 Node 后端）；若 URL 指定了 ?bridge=... 则使用指定地址
    const urlBridge = params.get('bridge') || window.GAME_BRIDGE_URL;
    const bridgeUrl = (urlBridge || location.origin || ls('neonBridgeUrl') || api.bridgeUrl).replace(/\/+$/, '');
    api._fixedBridgeUrl = urlBridge ? bridgeUrl.replace(/\/+$/, '') : null;
    api.bridgeUrl = bridgeUrl;
    lsSet('neonBridgeUrl', bridgeUrl);

    let clientId = ls('neonBridgeClientId');
    if (!clientId) {
      clientId = 'page-' + Math.random().toString(36).slice(2, 10);
      lsSet('neonBridgeClientId', clientId);
    }

    const postJSON = async (path, body, timeoutMs = 15000) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(bridgeUrl + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
      } finally { clearTimeout(timer); }
    };

    // 周期上报战局快照（仅在轮询活跃时上报）
    let pollingActive = false;
    setInterval(async () => {
      if (!pollingActive) return;
      try {
        await postJSON('/report', { clientId, state: api.snapshot({ detail: true }) }, 5000);
      } catch { /* 桥接停止时静默重试 */ }
    }, 1000);

    const runCommand = async (item) => {
      let out;
      try {
        const result = await api.execute(item.payload);
        out = { id: item.id, ok: true, result, state: api.snapshot({ detail: false }) };
      } catch (err) {
        out = { id: item.id, ok: false, error: err && err.message ? err.message : String(err), state: api.snapshot({ detail: false }) };
      }
      try { await postJSON('/result', out, 10000); } catch (e) { /* 忽略回传失败 */ }
    };

    // 串行拉取指令队列，避免多条并发指令争抢状态
    let chain = Promise.resolve();
    let runGen = 0;
    const startPolling = () => {
      if (pollingActive) return;
      pollingActive = true;
      api._neverPolled = false;
      const myGen = ++runGen;
      pollLoop(myGen);
    };
    const stopPolling = () => {
      pollingActive = false;
      runGen++;
      api.bridgeConnected = false;
    };
    api.bridgeResume = startPolling;
    api.bridgeStopPolling = stopPolling;

    const pollLoop = async (myGen) => {
      while (pollingActive && myGen === runGen) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 30000);
          let res;
          try {
            res = await fetch(`${bridgeUrl}/poll?clientId=${encodeURIComponent(clientId)}`, { signal: ctrl.signal });
          } finally { clearTimeout(timer); }
          if (!res.ok) {
            // 桥接后端停止时返回 503 或 ok:false，不反复报错刷屏
            if (!api.bridgeManaged) { api.bridgeStatus = 'stopped'; }
            throw new Error('HTTP ' + res.status);
          }
          // 收到 200 响应头即代表桥接服务在线，无需等长轮询 25 秒超时返回
          if (!api.bridgeConnected) {
            api.bridgeConnected = true;
            if (api.bridgeStatus === 'stopped') api.bridgeStatus = 'running';
            api._renderBadge();
          }
          const data = await res.json();
          if (data.stopped || data.ok === false) {
            stopPolling();
            api._renderBadge();
            break;
          }
          if (Array.isArray(data.commands) && data.commands.length) {
            const cmds = data.commands.slice();
            chain = chain.then(async () => { for (const c of cmds) await runCommand(c); });
          }
        } catch (e) {
          if (api.bridgeConnected) {
            api.bridgeConnected = false;
            if (!api.bridgeManaged) api.bridgeStatus = 'stopped';
            api._renderBadge();
          }
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    };
    // 等本轮同步代码（pollLoop 等声明）全部执行完后再启动首次检查与轮询
    setTimeout(async () => {
      await api._refreshBridgeStatus();
      if (api.bridgeStatus === 'running' || !api.bridgeManaged) startPolling();
      setTimeout(startPolling, 1500);
    }, 50);
  }

  window.addEventListener('load', () => {
    const attach = () => {
      if (!window.game) { setTimeout(attach, 50); return; }
      window.gameAPI = createGameAPI(window.game);
      window.gameAPI._preventAutoPauseHook = true;
      initBridgeClient(window.gameAPI);
      // 后台保活计时器：当标签页隐藏（浏览器冻结 requestAnimationFrame）且游戏处于 playing 时，
      // 用 setInterval 定时补推进逻辑帧，使外部脚本在切窗口/最小化时仍能持续闯关
      setInterval(() => {
        const g = window.game;
        if (g && document.hidden && g.state === 'playing' && g.advanceGame) {
          const now = performance.now();
          const elapsed = now - (g._bgLastTick || now - 50);
          g._bgLastTick = now;
          g.advanceGame(Math.min(120, Math.max(16, elapsed)), now);
        } else if (g) {
          g._bgLastTick = performance.now();
        }
      }, 50);
    };
    attach();
  });
})();
