/**
 * 无头仿真引擎（v2，与真实游戏对齐）
 * - 加载游戏真实 config.js / utils.js / entities.js / game.js 到独立 Node vm 中运行
 * - 注入用户自定义建筑属性覆盖 (TowerTuning.overrides)、升级倍率 (tierOverrides) 与禁用列表 (disabled)
 * - 修复 v1 中 Settings.load 空函数导致 hero.autoFire=false 的重大偏差
 * - 实现与 api.moveTo 等价的 BFS 寻路 + 冲刺（dash）移动，使英雄走位与实战一致
 * - 支持可复现种子随机（seed），去除纯视觉粒子/飘字以提速 3~5 倍
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
// 参与仿真的游戏源码（热重载：每次 createSim 按 mtime+size 检测变化，变更后自动重读）
const GAME_SOURCE_FILES = ['js/utils.js', 'js/config.js', 'js/entities.js', 'js/game.js'];
const BRAIN_FILE = path.join(__dirname, 'brain.js');
let _srcCache = { sig: '', sources: null, brainCode: '', hash: '' };

function sourceSignature() {
  const parts = [];
  for (const f of GAME_SOURCE_FILES) {
    try { const st = fs.statSync(path.join(GAME_DIR, f)); parts.push(`${f}:${st.mtimeMs}:${st.size}`); }
    catch { parts.push(`${f}:missing`); }
  }
  try { const st = fs.statSync(BRAIN_FILE); parts.push(`brain.js:${st.mtimeMs}:${st.size}`); }
  catch { parts.push('brain.js:missing'); }
  return parts.join('|');
}

/** 读取（或复用缓存的）游戏源码与大脑源码；文件一旦变化自动重载 —— 仿真器热重载入口 */
export function loadGameSources() {
  const sig = sourceSignature();
  if (_srcCache.sig === sig && _srcCache.sources) return _srcCache;
  const sources = GAME_SOURCE_FILES.map(f => ({ file: f, code: fs.readFileSync(path.join(GAME_DIR, f), 'utf8') }));
  const brainCode = fs.readFileSync(BRAIN_FILE, 'utf8');
  const h = crypto.createHash('sha1');
  for (const s of sources) { h.update(s.file + '\0'); h.update(s.code); }
  h.update('brain.js\0'); h.update(brainCode);
  _srcCache = { sig, sources, brainCode, hash: h.digest('hex').slice(0, 10) };
  return _srcCache;
}

/** 当前仿真源码签名（供进化器 / 测试判断热重载是否已生效） */
export function getGameSourcesInfo() {
  const s = loadGameSources();
  return { sig: s.sig, hash: s.hash };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 应用 TowerTuning 数据到 vm 上下文（兼容真实 importData 的完整快照/差量逻辑）
 * 支持 overrides 中 'pct.normal' 这类点路径字段名（与游戏内一致）
 */
function applyTuningToCtx(ctx, { towerOverrides, tierOverrides, disabled, fullTowers, fullTier, monsters }) {
  ctx.__inTowers = towerOverrides || {};
  ctx.__fullTowers = fullTowers || null;
  ctx.__fullTier = fullTier || null;
  ctx.__inTier = tierOverrides || {};
  ctx.__inDisabled = disabled || {};
  ctx.__inMonsters = monsters && typeof monsters === 'object' ? monsters : null;
  vm.runInContext(`
    (function() {
      if (__fullTowers && typeof __fullTowers === 'object') {
        for (const t in __fullTowers) {
          if (!TOWERS[t]) continue;
          for (const k of Object.keys(TOWERS[t])) delete TOWERS[t][k];
          for (const k in __fullTowers[t]) TOWERS[t][k] = JSON.parse(JSON.stringify(__fullTowers[t][k]));
        }
      }
      if (__fullTier && typeof __fullTier === 'object') {
        for (const g in TIER) if (Array.isArray(__fullTier[g])) for (let i = 0; i < TIER[g].length; i++) if (__fullTier[g][i] !== undefined) TIER[g][i] = __fullTier[g][i];
      }
      const changeCopy = JSON.parse(JSON.stringify(__inTowers));
      for (const type in changeCopy) {
        if (!TOWER_DEFAULTS[type]) continue;
        for (const k in changeCopy[type]) {
          // 兼容旧的 'a.b' 点键 与 嵌套对象
          const parts = k.split('.');
          let obj = TOWERS[type];
          for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
          if (obj) obj[parts[parts.length - 1]] = changeCopy[type][k];
        }
      }
      for (const key in __inTier) {
        const f = TIER_FIELDS[key];
        if (f) TIER[f.group][f.idx] = __inTier[key];
      }
      TowerTuning.disabled = {};
      for (const t in __inDisabled) if (TOWER_DEFAULTS[t] && __inDisabled[t]) TowerTuning.disabled[t] = true;
      // 怪物属性 / 寻路行为 / 无尽成长曲线覆盖（与页面端 MonsterTuning 同一套导入校验逻辑）
      if (typeof MonsterTuning !== 'undefined' && __inMonsters) MonsterTuning.applySnapshot(__inMonsters);
    })();
  `, ctx);
}

export function createSim({
  towerOverrides = null,
  tierOverrides = null,
  disabled = null,
  tuning = null,
  monsters = null,
  brainParams = {},
  seed = 12345,
  decisionInterval = 0.6,
  disableFx = true,
} = {}) {
  let monsterMeta = monsters;
  if (tuning && typeof tuning === 'object') {
    // 若传了从页面读取的完整 tuning（含 changes/towers/tier/disabled/monsters），优先用快照或差量
    if (tuning.towers && typeof tuning.towers === 'object') towerOverrides = tuning.towers;
    else if (tuning.changes) towerOverrides = tuning.changes;
    if (tuning.tier && typeof tuning.tier === 'object') tierOverrides = tuning.tier;
    else if (tuning.tierChanges) tierOverrides = tuning.tierChanges;
    if (tuning.disabled) disabled = tuning.disabled;
    if (!monsterMeta && tuning.monsters) monsterMeta = tuning.monsters;
  }
  // 热重载：每次创建仿真实例都检查游戏源码 / brain.js 是否变化，变化则自动重读
  const { sources: GAME_SOURCES, brainCode: BRAIN_CODE } = loadGameSources();

  const noop = () => {};
  const fakeArray = { length: 0, push: noop, filter: () => fakeArray, slice: () => [], forEach: noop };
  const rng = mulberry32(seed);
  const storage = new Map();
  // 沙箱内的 Math 使用独立种子随机，保证同 seed 完全可复现
  const sandboxMath = Object.create(Math);
  sandboxMath.random = rng;

  const ctx = {
    console: { log: noop, warn: noop, error: noop },
    Math: sandboxMath, JSON, Number, String, Boolean, Array, Object, Map, Set, Int16Array, Int32Array, Float32Array, Float64Array, Uint8Array, Uint32Array, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval,
    performance: { now: () => 0 },
    localStorage: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    requestAnimationFrame: noop,
    document: {
      hidden: false,
      getElementById: () => ({ getContext: () => ({}), addEventListener: noop, style: {}, clientWidth: 1160, clientHeight: 760, classList: { add: noop, remove: noop } }),
      createElement: () => ({ width: 100, height: 100, getContext: () => ({ createRadialGradient: () => ({ addColorStop: noop }), createLinearGradient: () => ({ addColorStop: noop }) }), style: {}, addEventListener: noop, appendChild: noop, setAttribute: noop, classList: { add: noop, remove: noop } }),
      addEventListener: noop, body: { appendChild: noop },
    },
    SFX: new Proxy({}, { get: () => noop }),
    UI: new Proxy({}, { get: () => noop }),
    Renderer: class { constructor() {} rebuildStatic() {} frame() {} },
    addEventListener: noop,
  };
  // 让 game.js 内 const Settings = {...} 读到真实 localStorage（空 -> 默认 autoFire:true）
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  for (const { file, code } of GAME_SOURCES) {
    vm.runInContext(code, ctx, { filename: file });
  }

  applyTuningToCtx(ctx, { towerOverrides, tierOverrides, disabled, fullTowers: tuning && tuning.towers, fullTier: tuning && tuning.tier, monsters: monsterMeta });

  // 加载大脑（在 vm 内运行 brain.js，避免跨 realm 类型问题）
  vm.runInContext(BRAIN_CODE, ctx, { filename: 'brain.js' });
  const NeonBrain = ctx.NeonBrain;

  const game = vm.runInContext(`new Game({ style: {}, getContext: () => ({}), addEventListener: () => {} })`, ctx);
  game.loadLevel('endless');
  game.state = 'playing';
  game.speed = 1;
  game.autoFire = true;
  game.saveRun = () => true; // 禁止仿真写存档

  if (disableFx) {
    game.spawnBurst = noop;
    game.spawnDebris = noop;
    game.spawnExplosion = noop;
    game.addFloat = noop;
    game.shake = noop;
    game.particles = [];
    game.floats = [];
    game.rings = [];
    game.beams = [];
    game.arcs = [];
    game.healLinks = [];
    // 视觉数组在 updateEffects 中每帧自动 filter 清理，开销极小，保持原生数组即可
  }

  const TOWERS = vm.runInContext('TOWERS', ctx);
  const TIER = vm.runInContext('TIER', ctx);
  const initialBlocked = Uint8Array.from(game.grid);
  const portals = game.level.portals.map(p => ({ gx: p.x, gy: p.y }));

  const env = {
    getGrid: () => {
      const blocked = Uint8Array.from(game.grid);
      const occupied = new Uint8Array(29 * 19);
      for (const t of game.towers) {
        if (t.dead) continue;
        if (!t.def.field && !t.def.trap) { occupied[t.gy * 29 + t.gx] = 1; blocked[t.gy * 29 + t.gx] = 1; }
      }
      return { blocked, noBuild: game.noBuild, occupied };
    },
    getInitialBlocked: () => initialBlocked,
    getPortals: () => portals,
    getTowerDefs: () => TOWERS,
    getTier: () => TIER,
    isDisabled: t => !enabledSet.has(t),
    getEnabledTypes: () => enabledSet,
    stuckMap: new Map(),
    buildBlacklist: new Map(),
    heroOrder: null,
    syncOccupiedFromTowers: (g, towers) => {
      g.occupied.fill(0);
      for (const t of towers) {
        const d = TOWERS[t.type];
        if (d && !d.field && !d.trap) g.occupied[t.gy * 29 + t.gx] = 1;
      }
    },
  };

  const brain = NeonBrain.createBrain(env, brainParams || {});

  const enabledSet = new Set(Object.keys(TOWERS).filter(t => vm.runInContext(`TowerTuning.isEnabled('${t}')`, ctx)));

  // 英雄寻路状态（模拟 api.moveTo 的 BFS 路径点 + 自动冲刺）
  let navGoal = null;
  let navWaypoints = [];
  let navWpIdx = 0;
  let navDashTimer = 0;

  function startNav(txTile, tyTile, gx, gy) {
    const sx = Math.max(0, Math.min(28, Math.floor(game.hero.x / 40))), sy = Math.max(0, Math.min(18, Math.floor(game.hero.y / 40)));
    const tx = Math.max(0, Math.min(28, txTile)), ty = Math.max(0, Math.min(18, tyTile));
    const prev = new Int32Array(29 * 19).fill(-1);
    const q = [sy * 29 + sx]; prev[q[0]] = q[0];
    for (let head = 0; head < q.length; head++) {
      const cur = q[head];
      if (cur === ty * 29 + tx) break;
      const cx = cur % 29, cy = (cur / 29) | 0;
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
        if (nx < 0 || ny < 0 || nx >= 29 || ny >= 19) continue;
        const ni = ny * 29 + nx;
        if (prev[ni] !== -1) continue;
        if (ni !== ty * 29 + tx && game.grid[ni] !== 0) continue;
        prev[ni] = cur; q.push(ni);
      }
    }
    const endIdx = ty * 29 + tx;
    if (prev[endIdx] === -1) return;
    const pts = [];
    let end = endIdx;
    while (end !== sy * 29 + sx) { pts.push({ x: (end % 29) * 40 + 20, y: (((end / 29) | 0) * 40 + 20) }); end = prev[end]; }
    pts.reverse();
    pts.push({ x: gx, y: gy });
    navWaypoints = pts;
    navWpIdx = 0;
    navGoal = { x: gx, y: gy, expire: game.time + 14 };
  }

  function stepNav(dt) {
    game.keys = {};
    if (!navGoal || game.time > navGoal.expire || !game.hero.alive) { navGoal = null; return; }
    const hx = game.hero.x, hy = game.hero.y;
    while (navWpIdx < navWaypoints.length && Math.hypot(hx - navWaypoints[navWpIdx].x, hy - navWaypoints[navWpIdx].y) < 22) navWpIdx++;
    if (Math.hypot(hx - navGoal.x, hy - navGoal.y) <= 16 || navWpIdx >= navWaypoints.length) { navGoal = null; return; }
    const wp = navWaypoints[navWpIdx];
    const dx = wp.x - hx, dy = wp.y - hy;
    if (dx > 8) game.keys.d = true; else if (dx < -8) game.keys.a = true;
    if (dy > 8) game.keys.s = true; else if (dy < -8) game.keys.w = true;
    navDashTimer -= dt;
    if (game.hero.dashCd <= 0 && navDashTimer <= 0 && Math.hypot(hx - navGoal.x, hy - navGoal.y) > 140) {
      game.pressed.add('dash');
      navDashTimer = 2.6;
    }
  }

  function applyActions(actions) {
    if (!Array.isArray(actions)) return;
    // 先处理建造/升级（保经济优先顺序由 brain 给定），同一动作失败不阻塞后续
    for (const a of actions) {
      try {
        if (a.action === 'build') {
          if (!enabledSet.has(a.type) || !TOWERS[a.type]) continue;
          if (game.validatePlace(a.gx, a.gy).ok) {
            game.buildType = a.type;
            game.placeTower(a.gx, a.gy);
            game.buildType = null;
          }
        } else if (a.action === 'upgrade') {
          const tw = game.towers.find(x => !x.dead && x.gx === a.gx && x.gy === a.gy);
          if (tw && tw.upgradeCost !== null && game.energy >= tw.upgradeCost) {
            game.selected = tw; game.upgradeSelected(); game.selected = null;
          }
        } else if (a.action === 'sell') {
          const tw = game.towers.find(x => !x.dead && x.gx === a.gx && x.gy === a.gy);
          if (tw) { game.selected = tw; game.sellSelected(); game.selected = null; }
        } else if (a.action === 'upgradeHero') {
          game.upgradeHero();
        } else if (a.action === 'repairCore') {
          game.repairCore();
        } else if (a.action === 'nextWave') {
          game.callNextWave();
        } else if (a.action === 'moveTo') {
          if (a.wait) {
            // 同步寻路（仿真里直接瞬时完成位置或按寻路点移动，sim 决策间隔短，wait 一般不用）
            const tx = a.x !== undefined ? a.x : a.gx * 40 + 20, ty = a.y !== undefined ? a.y : a.gy * 40 + 20;
            startNav(Math.floor(tx / 40), Math.floor(ty / 40), tx, ty);
          } else {
            const gx = a.gx !== undefined ? a.gx : Math.floor(a.x / 40);
            const gy = a.gy !== undefined ? a.gy : Math.floor(a.y / 40);
            const tx = a.x !== undefined ? a.x : gx * 40 + 20, ty = a.y !== undefined ? a.y : gy * 40 + 20;
            startNav(gx, gy, tx, ty);
          }
        } else if (a.action === 'dash') {
          game.pressed.add('dash');
        } else if (a.action === 'nova') {
          game.pressed.add('nova');
        } else if (a.action === 'setAutoFire') {
          game.autoFire = a.enabled !== false;
        } else if (a.action === 'fireExecute') {
          const tw = game.towers.find(x => !x.dead && x.gx === a.gx && x.gy === a.gy);
          if (tw) game.fireExecute(tw, a.x, a.y);
        }
      } catch { /* 忽略单条指令异常 */ }
    }
    if (game.buildType) game.buildType = null;
    if (game.selected) game.selected = null;
  }

  function snapOf() {
    const h = game.hero;
    return {
      state: game.state,
      time: game.time,
      energy: Math.floor(game.energy),
      autoFire: game.autoFire,
      core: { hp: game.coreHp, maxHp: game.coreMax },
      wave: { idx: game.waveIdx, state: game.waveState, prepTimer: game.prepTimer, hasNext: game.hasNextWave() },
      hero: { x: h.x, y: h.y, hp: h.hp, maxHp: h.maxHp, dashCd: h.dashCd, novaCd: h.novaCd, alive: h.alive, level: h.level, upgradeCost: h.upgradeCost },
      towers: game.towers.filter(t => !t.dead).map(t => ({
        type: t.type, gx: t.gx, gy: t.gy, x: t.cx, y: t.cy, lvl: t.lvl, maxLvl: t.maxLvl,
        upgradeCost: t.upgradeCost, range: t.stats.range, cooldown: t.cooldown, ready: t.def.manual && t.cooldown <= 0,
      })),
      portals,
    };
  }

  function enemiesOf() {
    const out = [];
    for (const e of game.enemies) {
      if (e.dead) continue;
      out.push({ x: e.x, y: e.y, elite: e.elite, type: e.type, fly: e.fly, hp: e.hp, maxHp: e.maxHp, fuseActive: e.fuseActive, fuseTimer: e.fuseTimer, fuseDefused: e.fuseDefused });
    }
    return out;
  }

  function snapshotSummary() {
    const cnt = {};
    for (const t of game.towers) if (!t.dead && t.type !== 'wall') cnt[t.type] = (cnt[t.type] || 0) + 1;
    return {
      state: game.state,
      wave: game.waveIdx,
      time: Math.round(game.time),
      coreHp: Math.round(game.coreHp),
      coreMax: game.coreMax,
      heroLevel: game.hero.level,
      kills: game.stats.kills,
      leaks: game.stats.leaks,
      towers: game.towers.length,
      avgLvl: game.towers.length ? +(game.towers.reduce((s, t) => s + t.lvl, 0) / game.towers.length).toFixed(2) : 0,
      mix: cnt,
    };
  }

  function run(maxGameSeconds = 10800, maxWave = 200, opts = {}) {
    const onWave = opts.onWave || null;
    const dt = opts.dt || 1 / 20; // 20Hz 逻辑步进（线段扫掠命中不穿模），比 30Hz 快 1.5 倍
    const maxRealMs = opts.maxRealMs || 30000; // 单局墙钟超时保护（防止变态阵型卡死 worker）
    let nextDecision = 0, lastLoggedWave = -1;
    const t0 = Date.now();

    while (game.state === 'playing' && game.waveIdx <= maxWave && game.time < maxGameSeconds) {
      if (maxRealMs > 0 && (game.waveIdx % 2 === 0) && (Date.now() - t0 > maxRealMs)) break;
      if (game.time >= nextDecision) {
        nextDecision = game.time + decisionInterval;
        const snap = snapOf();
        const res = brain.tick(snap, { towers: snap.towers, enemies: enemiesOf() });
        applyActions(res && res.actions);
        if (game.waveIdx !== lastLoggedWave) {
          lastLoggedWave = game.waveIdx;
          if (onWave) onWave(snapshotSummary());
        }
      }
      stepNav(dt);
      game.update(dt);
      if (disableFx && game.particles.length) game.particles.length = 0;
    }
    const summary = snapshotSummary();
    summary.timedOutByWallClock = game.state === 'playing' && (Date.now() - t0 > maxRealMs);
    summary.realMs = Date.now() - t0;
    return summary;
  }

  return { run, game, TOWERS, TIER, brain, enabledSet, applyActions, snapshotSummary, startNav, stepNav };
}
