/**
 * 无头仿真引擎：加载游戏真实 config.js / utils.js / entities.js / game.js 到 Node vm 中运行。
 * 支持注入用户自定义的建筑属性覆盖 (TowerTuning.overrides) 与禁用列表 (TowerTuning.disabled)。
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import './brain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');

export function createSim({ towerOverrides = null, tierOverrides = null, disabled = null, brainParams = {}, spawnDemolishersExtra = 0 } = {}) {
  const noop = () => {};
  const storage = new Map();
  const ctx = {
    console: { log: noop, warn: noop, error: noop },
    Math, JSON, Number, String, Boolean, Array, Object, Map, Set, Int16Array, Int32Array, Float32Array, Uint8Array, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, performance: { now: () => Date.now() },
    localStorage: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    requestAnimationFrame: noop,
    document: {
      getElementById: () => ({ getContext: () => ({}), addEventListener: noop, style: {}, clientWidth: 1160, clientHeight: 760 }),
      createElement: () => ({ style: {}, addEventListener: noop, appendChild: noop, setAttribute: noop, classList: { add: noop, remove: noop } }),
      addEventListener: noop, body: { appendChild: noop },
    },
    SFX: new Proxy({}, { get: () => noop }),
    Settings: { load: noop, save: noop, autoSaveSec: 0, autoFire: true, shakeMaxRate: 0, data: {} },
    RunSave: { clear: noop, write: () => true, load: () => null, VERSION: 1 },
    Progress: { load: () => ({ unlocked: 1, stars: [], bestEndless: 0 }), save: noop, record: noop, recordEndless: noop },
    UI: new Proxy({}, { get: () => noop }),
    Renderer: class { constructor() {} rebuildStatic() {} frame() {} },
    addEventListener: noop,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  for (const f of ['js/utils.js', 'js/config.js', 'js/entities.js', 'js/game.js']) {
    vm.runInContext(fs.readFileSync(path.join(GAME_DIR, f), 'utf8'), ctx, { filename: f });
  }

  // 注入用户塔属性覆盖（与游戏内 TowerTuning.importData 行为一致）
  if (towerOverrides) {
    ctx.__inTower = towerOverrides; ctx.__inTier = tierOverrides || {};
    vm.runInContext(`TowerTuning.importData({ changes: __inTower, tierChanges: __inTier });`, ctx);
  }
  if (disabled && typeof disabled === 'object') {
    vm.runInContext(`TowerTuning.disabled = ${JSON.stringify(disabled)}; TowerTuning.apply();`, ctx);
  }

  const game = vm.runInContext(`new Game({ style: {}, getContext: () => ({}), addEventListener: () => {} })`, ctx);
  game.loadLevel('endless');
  game.state = 'playing';

  const TOWERS = vm.runInContext('TOWERS', ctx);
  const TIER = vm.runInContext('TIER', ctx);
  const initialBlocked = Uint8Array.from(game.grid);

  const enabledSet = new Set(Object.keys(TOWERS).filter(t => vm.runInContext(`TowerTuning.isEnabled('${t}')`, ctx)));

  const env = {
    getGrid: () => {
      const occupied = new Uint8Array(29 * 19);
      for (const t of game.towers) if (!t.dead) occupied[t.gy * 29 + t.gx] = 1;
      return { blocked: Uint8Array.from(game.grid), noBuild: game.noBuild, occupied };
    },
    getInitialBlocked: () => initialBlocked,
    getPortals: () => game.level.portals.map(p => ({ gx: p.x, gy: p.y })),
    getTowerDefs: () => TOWERS,
    getTier: () => TIER,
    isDisabled: t => !enabledSet.has(t),
    getEnabledTypes: () => enabledSet,
    stuckMap: new Map(),
    buildBlacklist: new Map(),
    heroOrder: null,
    syncOccupiedFromTowers: (g, towers) => { for (const t of towers) g.occupied[t.gy * 29 + t.gx] = 1; },
  };

  const { createBrain } = globalThis.NeonBrain;
  const brain = createBrain(env, brainParams);

  function snapOf() {
    return {
      state: game.state,
      time: game.time,
      energy: Math.floor(game.energy),
      core: { hp: game.coreHp, maxHp: game.coreMax },
      wave: { idx: game.waveIdx, state: game.waveState, prepTimer: game.prepTimer, hasNext: game.hasNextWave() },
      hero: { x: game.hero.x, y: game.hero.y, hp: game.hero.hp, maxHp: game.hero.maxHp, novaCd: game.hero.novaCd, alive: game.hero.alive, level: game.hero.level, upgradeCost: game.hero.upgradeCost },
      towers: game.towers.filter(t => !t.dead).map(t => ({
        type: t.type, gx: t.gx, gy: t.gy, x: t.cx, y: t.cy, lvl: t.lvl, maxLvl: t.maxLvl,
        upgradeCost: t.upgradeCost, range: t.stats.range, cooldown: t.cooldown, ready: t.def.manual && t.cooldown <= 0,
      })),
      portals: game.level.portals.map(p => ({ gx: p.x, gy: p.y })),
    };
  }

  function enemiesOf() {
    return game.enemies.filter(e => !e.dead).map(e => ({
      x: e.x, y: e.y, elite: e.elite, type: e.type, fly: e.fly, hp: e.hp, maxHp: e.maxHp,
      fuseActive: e.fuseActive, fuseTimer: e.fuseTimer, fuseDefused: e.fuseDefused,
    }));
  }

  let lastExtraWave = -1;
  function runSteps(seconds, onTick) {
    const dt = 1 / 30;
    let nextDecision = 0;
    for (let t = 0; t < seconds; t += dt) {
      if (game.time >= nextDecision && brainRef) {
        nextDecision = game.time + 0.6;
        const snap = snapOf();
        const { actions } = brainRef.tick(snap, { towers: snap.towers, enemies: enemiesOf() });
        for (const a of actions) {
          try {
            if (a.action === 'build' && enabledSet.has(a.type)) {
              game.buildType = a.type; game.placeTower(a.gx, a.gy); game.buildType = null;
            } else if (a.action === 'upgrade') {
              const tw = game.towers.find(x => !x.dead && x.gx === a.gx && x.gy === a.gy);
              if (tw) { game.selected = tw; game.upgradeSelected(); game.selected = null; }
            } else if (a.action === 'upgradeHero') game.upgradeHero();
            else if (a.action === 'repairCore') game.repairCore();
            else if (a.action === 'nextWave') game.callNextWave();
            else if (a.action === 'moveTo') game.hero._navGoal = { x: a.gx * 40 + 20, y: a.gy * 40 + 20, expire: game.time + 10 };
            else if (a.action === 'fireExecute') {
              const tw = game.towers.find(x => !x.dead && x.gx === a.gx && x.gy === a.gy);
              if (tw) game.fireExecute(tw, a.x, a.y);
            }
          } catch {}
        }
      }
      stepOnce(dt);
      if (onTick) onTick(dt);
      if (game.state !== 'playing') break;
    }
  }
  const brainRef = brain;

  function stepOnce(dt = 1 / 30) {
    if (spawnDemolishersExtra > 0 && game.waveIdx !== lastExtraWave && game.waveState === 'combat' && game.waveIdx >= 5) {
      lastExtraWave = game.waveIdx;
      for (let i = 0; i < spawnDemolishersExtra; i++) {
        game.spawnEnemy({ type: 'demolisher', portal: (i * 3 + game.waveIdx) % game.level.portals.length });
      }
    }
    // 模拟 api.moveTo 寻路（BFS 流场绕障移动）
    game.keys = {};
    const goal = game.hero._navGoal;
    if (goal && game.time < goal.expire && game.hero.alive) {
      const sx = Math.floor(game.hero.x / 40), sy = Math.floor(game.hero.y / 40);
      const tx = Math.floor(goal.x / 40), ty = Math.floor(goal.y / 40);
      if (Math.hypot(game.hero.x - goal.x, game.hero.y - goal.y) < 20) game.hero._navGoal = null;
      else {
        const dist = new Int16Array(29 * 19).fill(-1);
        const q = [ty * 29 + tx]; dist[q[0]] = 0;
        for (let h = 0; h < q.length; h++) {
          const i = q[h], x = i % 29, y = (i / 29) | 0;
          for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + d[0], ny = y + d[1];
            if (nx < 0 || ny < 0 || nx >= 29 || ny >= 19) continue;
            const ni = ny * 29 + nx;
            if (dist[ni] >= 0 || game.grid[ni]) continue;
            dist[ni] = dist[i] + 1; q.push(ni);
          }
        }
        const hereD = dist[sy * 29 + sx];
        if (hereD > 0) {
          let bx = sx, by = sy;
          for (const [nx, ny] of [[sx + 1, sy], [sx - 1, sy], [sx, sy + 1], [sx, sy - 1]]) {
            if (nx >= 0 && ny >= 0 && nx < 29 && ny < 19 && dist[ny * 29 + nx] === hereD - 1) { bx = nx; by = ny; break; }
          }
          const dx = (bx * 40 + 20) - game.hero.x, dy = (by * 40 + 20) - game.hero.y;
          if (dx > 8) game.keys.d = true; else if (dx < -8) game.keys.a = true;
          if (dy > 8) game.keys.s = true; else if (dy < -8) game.keys.w = true;
        }
      }
    }
    game.update(dt);
  }

  function run(maxGameSeconds = 600, maxWave = 60, opts = {}) {
    const onWave = opts.onWave || null;
    const dt = 1 / 30;
    let nextDecision = 0, lastLoggedWave = -1;
    const t0 = Date.now();
    let stuckPeak = 0;

    while (game.state === 'playing' && game.waveIdx <= maxWave && game.time < maxGameSeconds) {
      if (game.time >= nextDecision) {
        nextDecision = game.time + 0.6;
        const snap = snapOf();
        const { actions } = brain.tick(snap, { towers: snap.towers, enemies: enemiesOf() });
        for (const a of actions) {
          try {
            if (a.action === 'build') {
              if (!enabledSet.has(a.type)) continue;
              game.buildType = a.type; game.placeTower(a.gx, a.gy); game.buildType = null;
            } else if (a.action === 'upgrade') {
              const t = game.towers.find(t => !t.dead && t.gx === a.gx && t.gy === a.gy);
              if (t) { game.selected = t; game.upgradeSelected(); game.selected = null; }
            } else if (a.action === 'sell') {
              const t = game.towers.find(t => !t.dead && t.gx === a.gx && t.gy === a.gy);
              if (t) { game.selected = t; game.sellSelected(); game.selected = null; }
            } else if (a.action === 'moveTo') {
              game.hero._navGoal = { x: a.gx * 40 + 20, y: a.gy * 40 + 20, expire: game.time + 12 };
            } else if (a.action === 'nova') {
              game.pressed.add('nova');
            } else if (a.action === 'repairCore') game.repairCore();
            else if (a.action === 'upgradeHero') game.upgradeHero();
            else if (a.action === 'nextWave') game.callNextWave();
            else if (a.action === 'fireExecute') {
              const t = game.towers.find(t => !t.dead && t.gx === a.gx && t.gy === a.gy);
              if (t) game.fireExecute(t, a.x, a.y);
            }
          } catch {}
        }
        if (game.waveIdx !== lastLoggedWave) {
          lastLoggedWave = game.waveIdx;
          if (onWave) onWave(snapshotSummary());
        }
      }
      stepOnce(dt);
    }
    const summary = snapshotSummary();
    summary.realMs = Date.now() - t0;
    return summary;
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

  return { run, runSteps, snapshotSummary, game, TOWERS, TIER, brain, enabledSet };
}
