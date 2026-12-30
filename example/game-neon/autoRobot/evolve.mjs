#!/usr/bin/env node
/**
 * 霓虹堡垒 · 多核常驻策略进化器（evolve.mjs）
 *
 * 用法：
 *   node evolve.mjs                     # 常驻进化（自动从游戏桥接读取当前建筑属性/启停版本，变化时自动适配）
 *   node evolve.mjs --workers 8         # 指定并行 worker 数（默认 CPU 核心数 - 2，范围 2~10）
 *   node evolve.mjs --once --gens 3     # 只进化 3 代然后退出
 *   node evolve.mjs --version-key xxxx  # 只对指定版本键进化（离线模式，用本地 user-tuning.json）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { computeVersionKey, computeRulesHash, describeVersion, versionDistance, normalizeTuningMeta } from './version-key.mjs';
import {
  loadVersion, loadVersionByMeta, recordUntriedCandidates,
  findPeerSeeds, loadIndex, saveIndex, applyEvalReeval,
} from './strategy-store.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
require('./brain.js');
const { SEED_GENOMES } = globalThis.NeonBrain;

const args = process.argv.slice(2);
function hasFlag(n) { return args.includes(n); }
function argVal(n, d) { const i = args.indexOf(n); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; }

const WORKERS = Math.max(2, Math.min(10, Number(argVal('--workers', Math.max(2, Math.min(10, os.cpus().length - 2))))));
const ONCE = hasFlag('--once');
const MAX_GENS = Number(argVal('--gens', ONCE ? 3 : 999999));
const FIXED_VERSION_KEY = argVal('--version-key', null);
const PREFERRED_URL = argVal('--url', null);
const EVAL_MAX_WAVE = Number(process.env.EVOLVE_MAX_WAVE || 150);
// 评估视界按“游戏内时间”固定，保证不同机器/并发负载下同一策略得分可复现（墙钟仅作为防卡死的极端保护）
const EVAL_MAX_SECONDS = Number(process.env.EVOLVE_MAX_SECONDS || 2400);
const EVAL_MAX_REAL_MS = Number(process.env.EVOLVE_MAX_REAL_MS || 90000);
const SEEDS_PER_CAND = Number(argVal('--seeds', 3));
// 固定评估种子（所有代共用，保证不同代 / 不同候选的仿真分可直接比较；也避免每代换种子带来的评估噪声）
const EVAL_SEEDS = Array.from({ length: SEEDS_PER_CAND }, (_, i) => 1000 + i * 137);
const EVAL_SCORE_VERSION = 4;
function currentEvalMeta() {
  return { scoreVersion: EVAL_SCORE_VERSION, maxSeconds: EVAL_MAX_SECONDS, seeds: SEEDS_PER_CAND, maxWave: EVAL_MAX_WAVE, seedList: EVAL_SEEDS };
}

function ts() { return new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
const log = (...a) => console.log(`[${ts()}]`, ...a);

// ---------------- 读取游戏当前建筑属性与启停版本 ----------------
async function fetchLiveMeta() {
  if (FIXED_VERSION_KEY) return null;
  const candidates = [PREFERRED_URL, process.env.GAME_BRIDGE_URL, 'http://127.0.0.1:35600', 'http://127.0.0.1:35556'].filter(Boolean);
  for (const base of candidates) {
    try {
      const hCtrl = new AbortController();
      const t = setTimeout(() => hCtrl.abort(), 2500);
      const h = await fetch(`${base.replace(/\/+$/, '')}/health`, { signal: hCtrl.signal }).then(r => r.json());
      clearTimeout(t);
      if (!h || !h.ok || !h.online) continue;

      const payload = {
        action: 'exec',
        code: `(() => {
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
        })()`,
        timeoutMs: 12000,
      };
      const r = await fetch(`${base.replace(/\/+$/, '')}/command`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }).then(r => r.json());
      if (r && r.ok && r.result && r.result.overrides) {
        return { meta: r.result, baseUrl: base };
      }
    } catch { /* 尝试下一个端口 */ }
  }
  return null;
}

function loadLocalTuningMeta() {
  const p = path.join(__dirname, 'user-tuning.json');
  const empty = { overrides: {}, tierOverrides: {}, disabled: {}, monsters: { overrides: {}, growth: {} } };
  if (fs.existsSync(p)) {
    try {
      const u = JSON.parse(fs.readFileSync(p, 'utf8'));
      const norm = normalizeTuningMeta({ overrides: u.changes || {}, tierOverrides: u.tierChanges || {}, disabled: u.disabled || {} });
      const m = u.monsters && typeof u.monsters === 'object' ? u.monsters : {};
      return {
        overrides: norm.overrides, tierOverrides: norm.tierOverrides, disabled: norm.disabled,
        monsters: { overrides: m.overrides || {}, growth: m.growth || {} },
      };
    } catch {}
  }
  return empty;
}

// 在线读到实时页面属性后，顺手同步一份到 user-tuning.json，保证离线模式 / 策略面板 / 命令行看到的版本与页面一致
function syncLiveTuningFile(meta) {
  try {
    const p = path.join(__dirname, 'user-tuning.json');
    const tmp = p + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      changes: meta.overrides || {}, tierChanges: meta.tierOverrides || {}, disabled: meta.disabled || {},
      monsters: meta.monsters || { overrides: {}, growth: {} },
    }, null, 2), 'utf8');
    fs.renameSync(tmp, p);
  } catch { /* 同步失败不影响版本判定 */ }
}

// 构造传给仿真器的 tuning（同时含 overrides 差量与 towers 完整快照、怪物与成长曲线覆盖）
function tuningForSim(meta) {
  return {
    changes: meta.overrides || {},
    tierChanges: meta.tierOverrides || {},
    disabled: meta.disabled || {},
    monsters: meta.monsters || { overrides: {}, growth: {} },
    ...(meta.towers ? { towers: meta.towers } : {}),
    ...(meta.tier ? { tier: meta.tier } : {}),
  };
}

// ---------------- 基因组变异与交叉算子 ----------------
function deepClone(x) { return JSON.parse(JSON.stringify(x)); }

function randomGenome(rng = Math.random) {
  const wp = Math.floor(rng() * 5);
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const weights = {
    pulse: pick([0.5, 0.8, 1.2, 1.8]), tesla: pick([0.5, 0.9, 1.4]), missile: pick([0.8, 1.3, 1.9, 2.4]),
    laser: pick([0.9, 1.5, 2.1, 2.8]), rift: pick([0, 0.5, 1.0, 1.6]), execute: pick([0.4, 0.9, 1.4]),
    cryo: pick([0.2, 0.45, 0.8]), emp: pick([0.2, 0.45, 0.8]), graviton: pick([0.15, 0.35, 0.6]),
    shield: pick([0.15, 0.35, 0.6]), repair: pick([0.15, 0.3, 0.5]),
    lava: pick([0, 0.3, 0.7]), mire: pick([0, 0.3, 0.7]), spore: pick([0, 0.3, 0.7]), bomb: 0, mine: 0,
  };
  return {
    wallPreset: wp,
    maxWalls: pick([0, 12, 20, 26, 32, 38]),
    wallBudgetPerTick: pick([2, 3, 4]),
    wallKeepEnergy: pick([40, 80, 150]),
    towerCaps: {
      pulse: pick([10, 14, 18, 24]), tesla: pick([8, 14, 20]), missile: pick([12, 20, 28, 40]),
      laser: pick([20, 34, 48, 64]), rift: pick([6, 12, 20]), execute: pick([4, 8, 12]),
      cryo: pick([2, 4, 6]), emp: pick([3, 5, 8]), graviton: pick([2, 4]), shield: pick([2, 3]), repair: pick([2, 3, 5]),
      lava: pick([3, 6, 10]), mire: pick([3, 5, 8]), spore: pick([3, 6, 10]), bomb: 0, mine: 0,
    },
    typeWeights: weights,
    earlyPulseBoost: pick([1.2, 1.8, 2.5]),
    midMissileBoost: Number((0.9 + rng() * 0.8).toFixed(2)),
    lateLaserBoost: Number((1.0 + rng() * 0.8).toFixed(2)),
    laserMinWave: pick([4, 5, 6, 8]), missileMinWave: pick([2, 3, 4, 5]), riftMinWave: pick([6, 8, 10, 12]),
    spotCoreDistTarget: Number((4.5 + rng() * 5).toFixed(1)),
    spotCoreDistPenalty: Number((0.05 + rng() * 0.2).toFixed(2)),
    spotPathSafety: Number((0.4 + rng() * 1.3).toFixed(2)),
    spotControlSynergy: Number((0.05 + rng() * 0.35).toFixed(2)),
    spotSpreadPenalty: Number((0.1 + rng() * 0.7).toFixed(2)),
    upgradePriority: Number((0.8 + rng() * 1.8).toFixed(2)),
    upgradeSpendRatio: Number((0.4 + rng() * 0.45).toFixed(2)),
    upgradeCostExp: Number((0.3 + rng() * 0.45).toFixed(2)),
    buildCostExp: Number((0.2 + rng() * 0.4).toFixed(2)),
    heroLevelTarget: pick([4, 5, 6, 7, 8, 9, 10]),
    heroCostShare: Number((0.2 + rng() * 0.4).toFixed(2)),
    heroMinWaveForHighLv: pick([10, 12, 14, 16]),
    heroOrbitRadius: pick([100, 130, 160, 200]),
    heroRetreatHpRatio: pick([0.22, 0.3, 0.4]),
    novaMinEnemies: pick([2, 3, 4]),
    repairThreshold: Number((0.45 + rng() * 0.3).toFixed(2)),
    repairReserveEnergy: pick([80, 120, 180]),
    callEarlyEnabled: true,
    callEarlyMinTowers: pick([3, 4, 5]),
  };
}

const CLAMP_RANGES = {
  maxWalls: [0, 42, 0], wallBudgetPerTick: [1, 6, 0], wallKeepEnergy: [0, 250, 0],
  earlyPulseBoost: [0.6, 3.5, 2], midMissileBoost: [0.5, 2.5, 2], lateLaserBoost: [0.5, 2.5, 2],
  laserMinWave: [3, 12, 0], missileMinWave: [1, 8, 0], riftMinWave: [4, 16, 0],
  spotCoreDistTarget: [3, 13, 1], spotCoreDistPenalty: [0.02, 0.4, 2], spotPathSafety: [0, 2.5, 2],
  spotControlSynergy: [0, 0.6, 2], spotSpreadPenalty: [0, 1.0, 2],
  upgradePriority: [0.4, 3.5, 2], upgradeSpendRatio: [0.2, 0.9, 2],
  upgradeCostExp: [0.2, 0.85, 2], buildCostExp: [0.1, 0.7, 2],
  heroLevelTarget: [3, 10, 0], heroCostShare: [0.12, 0.8, 2], heroMinWaveForHighLv: [8, 20, 0],
  heroOrbitRadius: [80, 260, 0], heroRetreatHpRatio: [0.15, 0.55, 2], novaMinEnemies: [1, 6, 0],
  repairThreshold: [0.3, 0.85, 2], repairReserveEnergy: [40, 350, 0], callEarlyMinTowers: [2, 8, 0],
};

function mutateGenome(parent, rng = Math.random, intensity = 1) {
  const g = deepClone(parent || {});
  const base = { ...deepClone(globalThis.NeonBrain.DEFAULT_GENOME), ...g };
  base.towerCaps = Object.assign({}, globalThis.NeonBrain.DEFAULT_GENOME.towerCaps, parent.towerCaps || {});
  base.typeWeights = Object.assign({}, globalThis.NeonBrain.DEFAULT_GENOME.typeWeights, parent.typeWeights || {});

  const mutateScalar = (obj, key) => {
    const spec = CLAMP_RANGES[key];
    if (!spec) return;
    const [lo, hi, dec] = spec;
    const span = hi - lo;
    let v = Number(obj[key] !== undefined ? obj[key] : base[key]) + (rng() - 0.5) * span * 0.38 * intensity;
    if (rng() < 0.12) v = lo + rng() * span; // 12% 概率跳跃探索新值
    v = Math.max(lo, Math.min(hi, v));
    obj[key] = dec === 0 ? Math.round(v) : Number(v.toFixed(dec));
  };

  // 每次变异 4~8 个基因位点
  const numMut = 4 + Math.floor(rng() * 5);
  const scalarKeys = Object.keys(CLAMP_RANGES);
  for (let m = 0; m < numMut; m++) {
    const r = rng();
    if (r < 0.1) {
      base.wallPreset = Math.floor(rng() * 5);
    } else if (r < 0.4) {
      // 塔权重变异
      const keys = Object.keys(base.typeWeights);
      const k = keys[Math.floor(rng() * keys.length)];
      let w = (base.typeWeights[k] || 0.5) * (0.5 + rng() * 1.1);
      if (rng() < 0.1) w = 0;
      base.typeWeights[k] = Number(Math.max(0, Math.min(3.5, w)).toFixed(2));
    } else if (r < 0.62) {
      // 数量上限变异
      const keys = Object.keys(base.towerCaps);
      const k = keys[Math.floor(rng() * keys.length)];
      if (k === 'bomb' || k === 'mine') continue;
      const cur = base.towerCaps[k] || 8;
      const nv = Math.round(cur * (0.6 + rng() * 0.9)) + (rng() < 0.2 ? -4 : 0);
      base.towerCaps[k] = Math.max(1, Math.min(100, nv));
    } else {
      const k = scalarKeys[Math.floor(rng() * scalarKeys.length)];
      mutateScalar(base, k);
    }
  }
  base.wallPreset = Math.max(0, Math.min(4, Math.floor(base.wallPreset)));
  return base;
}

function crossover(pa, pb, rng = Math.random) {
  const child = {};
  const allKeys = new Set([...Object.keys(pa), ...Object.keys(pb)]);
  for (const k of allKeys) {
    if (k === 'typeWeights' || k === 'towerCaps') {
      child[k] = {};
      const a = pa[k] || {}, b = pb[k] || {};
      for (const sub of new Set([...Object.keys(a), ...Object.keys(b)])) {
        child[k][sub] = rng() < 0.5 ? a[sub] : b[sub];
      }
    } else {
      child[k] = rng() < 0.5 ? pa[k] : pb[k];
    }
  }
  return child;
}

// ---------------- Worker 池（超时/异常自动回收重建，避免个别慢任务卡死整池） ----------------
export class WorkerPool {
  constructor(size, workerScript = path.join(__dirname, 'evolve-worker.mjs')) {
    this.size = size;
    this.workerScript = workerScript;
    this.slots = [];   // { worker, task: { id, resolve, timer } | null, dead: boolean }
    this.queue = [];
    this.closed = false;
    for (let i = 0; i < size; i++) this._spawn();
  }

  _spawn() {
    const worker = new Worker(this.workerScript);
    const slot = { worker, task: null, dead: false };
    worker.on('message', (msg) => {
      const task = slot.task;
      if (!task || !msg || msg.id !== task.id) return;
      clearTimeout(task.timer);
      slot.task = null;
      task.resolve(msg);
      this._drain();
    });
    const onFail = (errMsg) => {
      if (slot.dead) return;
      slot.dead = true;
      const task = slot.task;
      slot.task = null;
      if (task) {
        clearTimeout(task.timer);
        task.resolve({ ok: false, error: errMsg });
      }
      try { worker.terminate(); } catch {}
      this.slots = this.slots.filter(s => s !== slot);
      if (!this.closed) {
        this._spawn();
        this._drain();
      }
    };
    worker.on('error', (err) => onFail('Worker 异常: ' + (err && err.message ? err.message : String(err))));
    worker.on('exit', (code) => { if (!slot.dead && code !== 0) onFail(`Worker 异常退出 (code=${code})`); else if (!slot.dead) onFail('Worker 已退出'); });
    this.slots.push(slot);
    this._drain();
  }

  _drain() {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (slot.dead || slot.task) continue;
      if (!this.queue.length) return;
      const { job, resolve, hardTimeoutMs } = this.queue.shift();
      const id = Math.random().toString(36).slice(2);
      const task = { id, resolve, timer: null };
      task.timer = setTimeout(() => {
        if (slot.task !== task) return;
        slot.dead = true;
        slot.task = null;
        try { slot.worker.terminate(); } catch {}
        this.slots = this.slots.filter(s => s !== slot);
        resolve({ ok: false, error: 'worker timeout' });
        if (!this.closed) { this._spawn(); this._drain(); }
      }, hardTimeoutMs);
      slot.task = task;
      try {
        slot.worker.postMessage({ type: 'eval', id, ...job });
      } catch (err) {
        clearTimeout(task.timer);
        slot.task = null;
        slot.dead = true;
        this.slots = this.slots.filter(s => s !== slot);
        resolve({ ok: false, error: 'postMessage 失败: ' + err.message });
        if (!this.closed) { this._spawn(); this._drain(); }
      }
    }
  }

  run(job) {
    return new Promise((resolve) => {
      const seedsN = job.seeds?.length || 3;
      const perSeedMs = job.maxRealMs || 12000;
      // 单候选硬超时：实际单局墙钟开销 + 30 秒调度冗余（在任务真正派发时才开始计时）
      const hardTimeoutMs = job.timeoutMs != null ? job.timeoutMs : Math.round(perSeedMs * seedsN * 1.6) + 30000;
      this.queue.push({ job, resolve, hardTimeoutMs });
      this._drain();
    });
  }

  async close() {
    this.closed = true;
    await Promise.all(this.slots.map(s => s.worker.terminate().catch(() => {})));
  }
}

// ---------------- 主进化流程 ----------------
async function main() {
  log(`霓虹堡垒 · 常驻自动进化器启动（worker=${WORKERS}，单候选种子数=${SEEDS_PER_CAND}，上限 ${EVAL_MAX_WAVE} 波 / 墙钟 ${EVAL_MAX_REAL_MS}ms）`);
  const pool = new WorkerPool(WORKERS);
  let running = true;
  process.on('SIGINT', async () => { log('收到退出信号，正在关闭进化器...'); running = false; await pool.close(); process.exit(0); });

  // 初始版本来源：优先实时游戏，其次本地 user-tuning.json
  let currentMeta = null, currentSimTuning = null, currentVersionKey = null, currentLabel = '';
  let lastFetchAt = 0;
  let modeNote = '';
  let lastRulesHash = computeRulesHash();

  const refreshTargetVersion = async (force = false) => {
    if (Date.now() - lastFetchAt < 15000 && !force && currentVersionKey) return;
    lastFetchAt = Date.now();

    if (FIXED_VERSION_KEY) {
      const doc = loadVersion(FIXED_VERSION_KEY);
      currentVersionKey = doc.versionKey;
      currentMeta = { overrides: doc.tuning.overrides, tierOverrides: doc.tuning.tierOverrides, disabled: doc.tuning.disabled, monsters: doc.monsters || { overrides: {}, growth: {} } };
      currentSimTuning = tuningForSim(currentMeta);
      currentLabel = doc.label;
      return;
    }

    const live = await fetchLiveMeta();
    let meta;
    if (live) {
      meta = live.meta;
      syncLiveTuningFile(meta);
      if (modeNote !== 'live') { log(`已连接游戏桥接 ${live.baseUrl}，开启实时版本适配（每 15 秒检测建筑 / 怪物属性、成长曲线与启停变化）`); modeNote = 'live'; }
    } else {
      const local = loadLocalTuningMeta();
      meta = { overrides: local.overrides, tierOverrides: local.tierOverrides, disabled: local.disabled, enabledMap: null, monsters: local.monsters };
      if (modeNote !== 'offline') { log('未检测到在线游戏页面，使用本地 user-tuning.json 属性进化（游戏打开后自动切到实时版本）'); modeNote = 'offline'; }
    }
    const rulesHash = computeRulesHash();
    if (rulesHash !== lastRulesHash) {
      log(`🧬 检测到规则源码变化（js/*.js 或 brain.js）：规则哈希 ${lastRulesHash} -> ${rulesHash}，仿真器将在下一批评估自动热重载并切换到新版本策略库`);
      lastRulesHash = rulesHash;
    }
    const vk = computeVersionKey(meta);
    currentMeta = meta;
    currentSimTuning = tuningForSim(meta);
    currentLabel = describeVersion(meta);
    if (vk !== currentVersionKey) {
      log(`目标版本切换/确定：${vk} [${currentLabel}]`);
      currentVersionKey = vk;
      // 确保 index.activeVersionKey 同步（若当前 auto 模式）
      const idx = loadIndex();
      if (idx.mode === 'auto') saveIndex({ activeVersionKey: vk });

      // 若该版本还没有任何策略，跨版本热启动注入 peer seeds（直接评估后加入 untried）
      const doc = loadVersionByMeta(meta);
      if (!doc.untried.length && !doc.played.length) {
        const peers = findPeerSeeds(meta, 12);
        if (peers.length) {
          log(`版本 ${vk} 暂无策略，正在从相似版本迁移 ${Math.min(peers.length, 10)} 个精英种子基因...`);
          const initCands = [
            ...SEED_GENOMES.map(s => ({ name: s.name, genome: globalThis.NeonBrain.normalizeGenome(s.genome), origin: 'seed-preset' })),
            ...peers.map((p, i) => ({ name: `迁移种子${i + 1}`, genome: p.genome, origin: p.origin })),
          ];
          // 先给 peer seeds 重新计算基因组默认值规范化（嵌套合并）
          const normCands = initCands.map(c => ({ ...c, genome: globalThis.NeonBrain.normalizeGenome(c.genome) }));
          const migSeeds = EVAL_SEEDS;
          const jobs = normCands.map(c => pool.run({ tuning: currentSimTuning, genome: c.genome, seeds: migSeeds, maxWave: EVAL_MAX_WAVE, maxSeconds: EVAL_MAX_SECONDS, maxRealMs: EVAL_MAX_REAL_MS }));
          const results = await Promise.all(jobs);
          const toStore = [];
          results.forEach((r, i) => {
            if (r.ok) toStore.push({ ...normCands[i], simScore: r.simScore, simAvgWave: r.simAvgWave, simMinWave: r.simMinWave, simWaves: r.simWaves });
          });
          toStore.sort((a, b) => b.simScore - a.simScore);
          recordUntriedCandidates(meta, toStore, { generation: 0, evaluated: toStore.length, evalMeta: currentEvalMeta() });
          if (toStore[0]) log(`迁移评估完成：最佳初始种子仿真波次 min=${toStore[0].simMinWave} avg=${toStore[0].simAvgWave} score=${toStore[0].simScore}`);
        }
      }
    }
  };

  // 评估基准（游戏内时长/种子数/评分版本）变化时，重评当前版本已有基因组，保证新旧仿真分可比
  async function ensureEvalMeta() {
    const meta = currentMeta || loadLocalTuningMeta();
    const doc = loadVersionByMeta(meta);
    const cur = currentEvalMeta();
    const old = doc.evaluation;
    if (old && old.scoreVersion === cur.scoreVersion && old.maxSeconds === cur.maxSeconds
      && old.seeds === cur.seeds && old.maxWave === cur.maxWave) return;
    const items = [
      ...doc.untried.map(u => ({ id: u.id, genome: u.genome, inPlayed: false })),
      ...doc.played.map(p => ({ id: p.id, genome: p.genome, inPlayed: true })),
    ];
    if (!items.length) {
      applyEvalReeval(meta, [], cur);
      return;
    }
    log(`评估基准更新为 游戏内${cur.maxSeconds}s / ${cur.seeds}种子（旧仿真分不可直接比较），正在重评 ${doc.untried.length} 个未实战候选与 ${doc.played.length} 个实战档案...`);
    const t0 = Date.now();
    const seeds = EVAL_SEEDS;
    const results = await Promise.all(items.map(it => pool.run({ tuning: currentSimTuning, genome: it.genome, seeds, maxWave: EVAL_MAX_WAVE, maxSeconds: EVAL_MAX_SECONDS, maxRealMs: EVAL_MAX_REAL_MS })));
    const updates = [];
    results.forEach((r, i) => {
      if (r && r.ok) updates.push({ id: items[i].id, inPlayed: items[i].inPlayed, simScore: r.simScore, simAvgWave: r.simAvgWave, simMinWave: r.simMinWave, simWaves: r.simWaves });
    });
    const nextDoc = applyEvalReeval(meta, updates, cur);
    const bestPlayedSim = nextDoc.played.reduce((m, p) => Math.max(m, p.simScore || 0), 0);
    log(`重评完成 耗时=${((Date.now() - t0) / 1000).toFixed(1)}s | 未实战榜一 sim=${nextDoc.untried[0]?.simScore} (min=${nextDoc.untried[0]?.simMinWave}波 avg=${nextDoc.untried[0]?.simAvgWave}波) | 实战档案最高仿真分=${bestPlayedSim}`);
  }

  await refreshTargetVersion(true);
  await ensureEvalMeta();

  let gen = 0;
  let globalBestScore = -1;

  while (running && gen < MAX_GENS) {
    gen++;
    await refreshTargetVersion(true);
    await ensureEvalMeta();
    const meta = currentMeta || loadLocalTuningMeta();
    const doc = loadVersionByMeta(meta);
    const versionKey = computeVersionKey(meta);
    const simTuning = currentSimTuning || { changes: meta.overrides || {}, tierChanges: meta.tierOverrides || {}, disabled: meta.disabled || {}, monsters: meta.monsters || { overrides: {}, growth: {} } };

    // 父本池：未实战榜 + 实战档案中的高分策略 + 精英种子
    const parents = [];
    const seen = new Set();
    const pushParent = (g, w, name) => {
      const gs = JSON.stringify(g);
      if (seen.has(gs)) return;
      seen.add(gs);
      parents.push({ genome: g, weight: w, name });
    };
    for (const u of doc.untried) pushParent(u.genome, u.simScore || 1, u.name);
    for (const p of doc.played) pushParent(p.genome, (p.bestWave || 0) * 150 + (p.simScore || 0), `实战:${p.name}`);
    if (doc.evolution && doc.evolution.eliteGenome) pushParent(doc.evolution.eliteGenome, (doc.evolution.bestSimScoreEver || 0), '历史最优基因');
    if (!parents.length) {
      for (const s of SEED_GENOMES) pushParent(globalThis.NeonBrain.normalizeGenome(s.genome), 100, s.name);
    }

    // 生成候选种群：80% 精英变异 + 10% 交叉 + 10% 随机探索 + 首轮加入预设
    const popSize = Math.max(WORKERS * 2, 16);
    const candidates = [];
    if (gen === 1) {
      for (const s of SEED_GENOMES) candidates.push({ name: s.name, genome: globalThis.NeonBrain.normalizeGenome(s.genome), origin: 'preset' });
    }
    // 总是保留当前榜一精英（确认其在不同种子下的稳定性）
    candidates.push({ name: `精英保留G${gen}`, genome: parents[0].genome, origin: 'elite-repeat' });

    while (candidates.length < popSize) {
      const r = Math.random();
      let g, origin;
      if (r < 0.16 || parents.length < 2) {
        g = randomGenome();
        origin = 'random-explore';
      } else if (r < 0.3) {
        const p1 = parents[Math.floor(Math.random() * Math.min(parents.length, 6))].genome;
        const p2 = parents[Math.floor(Math.random() * parents.length)].genome;
        g = mutateGenome(crossover(p1, p2), Math.random, 0.7);
        origin = 'crossover';
      } else {
        // 锦标赛选择父本（偏重高分，但不只盯第一）
        const a = parents[Math.floor(Math.random() * Math.min(parents.length, 8))];
        const b = parents[Math.floor(Math.random() * parents.length)];
        const baseP = a.weight >= b.weight ? a : b;
        g = mutateGenome(baseP.genome, Math.random, Math.random() < 0.3 ? 1.8 : 1.0);
        origin = 'mutate';
      }
      const norm = globalThis.NeonBrain.normalizeGenome(g);
      candidates.push({ name: `G${gen}-${candidates.length}`, genome: norm, origin });
    }

    const gStart = Date.now();
    const seedsList = EVAL_SEEDS;
    const results = await Promise.all(candidates.map(c =>
      pool.run({ tuning: simTuning, genome: c.genome, seeds: seedsList, maxWave: EVAL_MAX_WAVE, maxSeconds: EVAL_MAX_SECONDS, maxRealMs: EVAL_MAX_REAL_MS })
    ));

    const evaluated = [];
    results.forEach((r, i) => {
      if (r && r.ok) {
        evaluated.push({ ...candidates[i], simScore: r.simScore, simAvgWave: r.simAvgWave, simMinWave: r.simMinWave, simWaves: r.simWaves, wallTimeout: !!r.wallTimeout });
      }
    });
    evaluated.sort((a, b) => b.simScore - a.simScore);

    if (evaluated.length) {
      const top = evaluated[0];
      const wallTimeoutN = evaluated.filter(e => e.wallTimeout).length;
      if (top.simScore > globalBestScore) globalBestScore = top.simScore;
      const eliteGenome = (doc.evolution && doc.evolution.eliteGenome && doc.evolution.bestSimScoreEver > top.simScore)
        ? doc.evolution.eliteGenome : top.genome;

      // 未实战 Top10 入库
      const nextDoc = recordUntriedCandidates(meta, evaluated, {
        generation: doc.evolution.generation + 1,
        evaluated: evaluated.length,
        eliteGenome,
        evalMeta: currentEvalMeta(),
      });

      // 同步一份最新最优参数到 trained-config.json（向后兼容 --retrain / 旧启动方式）
      try {
        fs.writeFileSync(path.join(__dirname, 'trained-config.json'), JSON.stringify({
          trainedAt: new Date().toISOString(),
          source: 'evolve.mjs',
          versionKey,
          bestName: top.name,
          bestScore: top.simScore,
          bestParams: top.genome,
          summary: { wave: top.simAvgWave, minWave: top.simMinWave, waves: top.simWaves },
        }, null, 2), 'utf8');
      } catch {}

      log(`第 ${doc.evolution.generation + 1} 代完成 [${versionKey}] 耗时=${((Date.now() - gStart) / 1000).toFixed(1)}s | 本轮最佳 ${top.name}: min=${top.simMinWave}波 avg=${top.simAvgWave}波 (seeds=${JSON.stringify(top.simWaves)}) score=${top.simScore} | 当前未实战榜一 sim=${nextDoc.untried[0]?.simScore} (min=${nextDoc.untried[0]?.simMinWave}波) | 实战档案 ${nextDoc.played.length} 个${wallTimeoutN ? ` | 墙钟保护触发 ${wallTimeoutN} 个` : ''}`);
    } else {
      log(`第 ${gen} 代全部评估失败，跳过`);
    }

    // 每 2 代顺便检查一下其它未使用的版本是否仍活跃不需要额外处理；版本切换由下一轮自动检测完成
    if (ONCE && gen >= MAX_GENS) break;
    await new Promise(r => setTimeout(r, 200));
  }

  await pool.close();
  log('进化器正常结束。');
}

const __isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (__isMain) {
  main().catch(err => {
    console.error('进化器异常退出:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
