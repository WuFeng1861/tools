/**
 * 策略库管理模块（多进程安全：原子写入 + 重试合并）
 *
 * 目录结构（autoRobot/strategies/）：
 *   index.json                  — 全局控制：mode（auto/manual/bestPlayed）、selectedStrategyId、activeVersionKey
 *   elite-pool.json             — 跨版本共享的精英基因组种子池（用于新版本冷启动/热启动变异）
 *   versions/<versionKey>.json  — 每个建筑属性/启停版本独立的策略库：
 *       untried: 未实战 Top10（最多 10 条，按 simScore 排序，滚动替换）
 *       played:  实战永久档案（一旦被实战验证即永久保存，绝不自动淘汰，可手动删除）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { computeVersionKey, computeRulesHash, normalizeTuningMeta, normalizeMonsterMeta, describeVersion, versionDistance } from './version-key.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STRATEGY_DIR = path.join(__dirname, 'strategies');
export const VERSIONS_DIR = path.join(STRATEGY_DIR, 'versions');
const INDEX_FILE = path.join(STRATEGY_DIR, 'index.json');
const ELITE_POOL_FILE = path.join(STRATEGY_DIR, 'elite-pool.json');
export const UNTRIED_LIMIT = 10;
export const ELITE_POOL_LIMIT = 40;

export function shortId(prefix = 's') {
  return prefix + '-' + crypto.randomBytes(4).toString('hex');
}

export function ensureDirs() {
  fs.mkdirSync(VERSIONS_DIR, { recursive: true });
}

export function readJsonSafe(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(file, data) {
  ensureDirs();
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (attempt === 7) { try { fs.copyFileSync(tmp, file); fs.unlinkSync(tmp); } catch {} }
      // Windows 下目标文件被其它进程短暂占用时，退避重试
      const start = Date.now();
      while (Date.now() - start < 30) { /* short spin */ }
    }
  }
}

export function versionFile(versionKey) {
  return path.join(VERSIONS_DIR, `${versionKey}.json`);
}

// ---------------- 当前对局检查点（防止 robot 进程被强行结束时丢失战绩） ----------------
const LIVE_BATTLE_FILE = path.join(STRATEGY_DIR, 'live-battle.json');

export function saveLiveBattle(data) {
  try {
    writeJsonAtomic(LIVE_BATTLE_FILE, Object.assign({}, data, { savedAt: new Date().toISOString() }));
  } catch { /* 检查点写入失败不影响实战 */ }
}

export function loadLiveBattle() {
  return readJsonSafe(LIVE_BATTLE_FILE, null);
}

export function clearLiveBattle() {
  try { if (fs.existsSync(LIVE_BATTLE_FILE)) fs.unlinkSync(LIVE_BATTLE_FILE); } catch { /* ignore */ }
}

// ---------------- 全局控制 index.json ----------------
export function loadIndex() {
  return readJsonSafe(INDEX_FILE, null) || {
    mode: 'auto',               // auto: 自动使用当前版本最优（优先实战最佳，无实战最佳则用仿真榜一实战以生成实战最佳）
    selectedStrategyId: null,   // manual 模式：固定使用指定 ID 的策略
    activeVersionKey: null,
    updatedAt: new Date().toISOString(),
  };
}

export function saveIndex(patch) {
  const cur = loadIndex();
  const next = Object.assign({}, cur, patch, { updatedAt: new Date().toISOString() });
  writeJsonAtomic(INDEX_FILE, next);
  return next;
}

// ---------------- 版本策略库 ----------------
export function loadVersion(versionKey, metaForInit = null) {
  ensureDirs();
  const vf = versionFile(versionKey);
  const cur = readJsonSafe(vf, null);
  if (cur) return cur;
  const norm = metaForInit ? normalizeTuningMeta(metaForInit) : { overrides: {}, tierOverrides: {}, disabled: {} };
  const monsters = metaForInit ? normalizeMonsterMeta(metaForInit) : { overrides: {}, growth: {} };
  const rulesHash = metaForInit && metaForInit.rulesHash ? metaForInit.rulesHash : computeRulesHash();
  const init = {
    versionKey,
    versionScheme: 2,
    label: metaForInit ? describeVersion(metaForInit) : '默认',
    tuning: norm,
    monsters,
    rulesHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    evolution: { generation: 0, totalEvaluated: 0, bestSimWaveEver: 0, bestSimScoreEver: 0, lastGenerationAt: null, eliteGenome: null },
    untried: [],
    played: [],
  };
  writeJsonAtomic(vf, init);
  return init;
}

export function loadVersionByMeta(meta) {
  const key = computeVersionKey(meta);
  return loadVersion(key, meta);
}

/**
 * 将未实战策略写入版本 untried 榜（最多保留最强 10 条，按 simScore 降序）
 * 同时更新 elite-pool（跨版本共享基因种子池）
 */
export function recordUntriedCandidates(meta, candidates, evoStats = null) {
  const versionKey = computeVersionKey(meta);
  const vf = versionFile(versionKey);
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = loadVersion(versionKey, meta);
    let maxSim = doc.evolution.bestSimScoreEver || 0, maxWave = doc.evolution.bestSimWaveEver || 0;

    for (const c of candidates) {
      if (!c || !c.genome) continue;
      const id = c.id || shortId('u');
      // 去重：同版本下同 genome 或同 id 已存在则跳过（避免重复克隆占满 Top10）
      const gStr = JSON.stringify(c.genome);
      const dup = doc.untried.find(x => JSON.stringify(x.genome) === gStr);
      if (dup) {
        // 若分数更高（例如复评更准），更新分数并置顶刷新
        if ((c.simScore || 0) > (dup.simScore || 0)) {
          dup.simScore = c.simScore; dup.simWaves = c.simWaves; dup.simAvgWave = c.simAvgWave;
          if (c.simMinWave !== undefined) dup.simMinWave = c.simMinWave;
        }
        continue;
      }
      const alreadyPlayed = doc.played.some(x => x.genome && JSON.stringify(x.genome) === gStr);
      if (alreadyPlayed) continue; // 已实战过的进 played，不占未实战榜

      doc.untried.push({
        id,
        name: c.name || `策略-${id.slice(2, 6)}`,
        genome: c.genome,
        simScore: Math.round(c.simScore || 0),
        simAvgWave: c.simAvgWave !== undefined ? Math.round(c.simAvgWave * 10) / 10 : (c.simWave || 0),
        simMinWave: c.simMinWave || c.simWave || 0,
        simWaves: c.simWaves || [],
        generation: evoStats && evoStats.generation !== undefined ? evoStats.generation : (doc.evolution.generation || 0),
        origin: c.origin || 'evolved',
        createdAt: new Date().toISOString(),
      });
      if ((c.simScore || 0) > maxSim) maxSim = Math.round(c.simScore || 0);
      const mw = c.simMinWave || (c.simWaves ? Math.max(...c.simWaves) : c.simWave) || 0;
      if (mw > maxWave) maxWave = mw;
    }

    doc.untried.sort((a, b) => (b.simScore || 0) - (a.simScore || 0));
    doc.untried = doc.untried.slice(0, UNTRIED_LIMIT);
    doc.evolution.bestSimScoreEver = Math.max(maxSim, doc.untried[0]?.simScore || 0);
    doc.evolution.bestSimWaveEver = Math.max(maxWave, doc.evolution.bestSimWaveEver || 0);
    if (evoStats) {
      Object.assign(doc.evolution, {
        generation: evoStats.generation ?? doc.evolution.generation,
        totalEvaluated: (doc.evolution.totalEvaluated || 0) + (evoStats.evaluated || 0),
        lastGenerationAt: new Date().toISOString(),
      });
      if (evoStats.eliteGenome) doc.evolution.eliteGenome = evoStats.eliteGenome;
      if (evoStats.evalMeta) doc.evaluation = evoStats.evalMeta;
    }
    doc.updatedAt = new Date().toISOString();
    writeJsonAtomic(vf, doc);

    // 更新全局 elite-pool（跨版本热启动用）
    updateElitePool(doc, candidates);
    return doc;
  }
  return loadVersion(versionKey, meta);
}

function updateElitePool(versionDoc, newCandidates) {
  const pool = readJsonSafe(ELITE_POOL_FILE, null) || { items: [] };
  const existingStrs = new Set(pool.items.map(x => JSON.stringify(x.genome)));
  const versionMeta = {
    overrides: versionDoc.tuning && versionDoc.tuning.overrides, tierOverrides: versionDoc.tuning && versionDoc.tuning.tierOverrides,
    disabled: versionDoc.tuning && versionDoc.tuning.disabled, monsters: versionDoc.monsters, rulesHash: versionDoc.rulesHash,
  };
  for (const c of newCandidates || []) {
    if (!c || !c.genome || !c.simScore) continue;
    const gs = JSON.stringify(c.genome);
    if (existingStrs.has(gs)) continue;
    existingStrs.add(gs);
    pool.items.push({
      genome: c.genome, simScore: c.simScore, simMinWave: c.simMinWave || 0,
      sourceVersionKey: versionDoc.versionKey, tuning: versionDoc.tuning, monsters: versionDoc.monsters || { overrides: {}, growth: {} },
      rulesHash: versionDoc.rulesHash, updatedAt: new Date().toISOString(),
    });
  }
  // 也把该版本实战过的最强策略放进全局基因池供其它版本借鉴
  for (const p of versionDoc.played) {
    const gs = JSON.stringify(p.genome);
    if (!existingStrs.has(gs)) {
      existingStrs.add(gs);
      pool.items.push({
        genome: p.genome, simScore: p.simScore || (p.bestWave || 0) * 1000 + 5000, simMinWave: p.bestWave || 0,
        sourceVersionKey: versionDoc.versionKey, tuning: versionDoc.tuning, monsters: versionDoc.monsters || { overrides: {}, growth: {} },
        rulesHash: versionDoc.rulesHash, isPlayedChampion: true, updatedAt: new Date().toISOString(),
      });
    }
  }
  pool.items.sort((a, b) => (b.simScore || 0) - (a.simScore || 0));
  pool.items = pool.items.slice(0, ELITE_POOL_LIMIT);
  pool.updatedAt = new Date().toISOString();
  writeJsonAtomic(ELITE_POOL_FILE, pool);
}

/**
 * 评估基准变更后，刷新已有策略的仿真分（不改动实战战绩档案的任何实战记录）
 */
export function applyEvalReeval(meta, updates, evaluation) {
  const versionKey = computeVersionKey(meta);
  const vf = versionFile(versionKey);
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = loadVersion(versionKey, meta);
    const map = new Map((updates || []).map(u => [u.inPlayed ? 'p:' + u.id : 'u:' + u.id, u]));
    const applyTo = (entry, u) => {
      if (!entry || !u) return;
      entry.simScore = u.simScore;
      entry.simAvgWave = u.simAvgWave;
      entry.simMinWave = u.simMinWave;
      if (u.simWaves) entry.simWaves = u.simWaves;
    };
    for (const p of doc.played) applyTo(p, map.get('p:' + p.id));
    for (const u of doc.untried) applyTo(u, map.get('u:' + u.id));
    doc.untried.sort((a, b) => (b.simScore || 0) - (a.simScore || 0));
    doc.untried = doc.untried.slice(0, UNTRIED_LIMIT);
    doc.evaluation = evaluation;
    doc.evolution.bestSimScoreEver = Math.max(doc.evolution.bestSimScoreEver || 0, doc.untried[0]?.simScore || 0);
    doc.updatedAt = new Date().toISOString();
    writeJsonAtomic(vf, doc);
    return doc;
  }
  return loadVersion(versionKey, meta);
}

export function loadElitePool() {
  return readJsonSafe(ELITE_POOL_FILE, null) || { items: [] };
}

const peerDistMeta = (meta) => ({
  overrides: meta.overrides || {}, tierOverrides: meta.tierOverrides || {}, disabled: meta.disabled || {},
  monsters: meta.monsters || { overrides: {}, growth: {} }, rulesHash: meta.rulesHash,
});
const docToDistMeta = (doc) => ({
  overrides: (doc.tuning && doc.tuning.overrides) || {}, tierOverrides: (doc.tuning && doc.tuning.tierOverrides) || {},
  disabled: (doc.tuning && doc.tuning.disabled) || {}, monsters: doc.monsters || { overrides: {}, growth: {} }, rulesHash: doc.rulesHash,
});

/**
 * 跨版本种子迁移：按版本差异距离，从其它版本的实战冠军与仿真精英中挑选最相似的基因作为新版本起点。
 * 规则源码（游戏逻辑 / 怪物行为 / 大脑）不同的版本不互相迁移。
 */
export function findPeerSeeds(meta, limit = 20) {
  ensureDirs();
  const results = [];
  const seenGenome = new Set();
  const cur = peerDistMeta(meta);
  // 1) 其它版本的实战冠军（最优先借鉴）
  for (const f of fs.readdirSync(VERSIONS_DIR).filter(f => f.endsWith('.json'))) {
    const doc = readJsonSafe(path.join(VERSIONS_DIR, f), null);
    if (!doc || !doc.tuning) continue;
    const dist = versionDistance(cur, docToDistMeta(doc));
    if (dist >= 1000) continue; // 规则源码不同，不迁移
    for (const p of (doc.played || [])) {
      const gs = JSON.stringify(p.genome);
      if (seenGenome.has(gs)) continue;
      seenGenome.add(gs);
      results.push({ genome: p.genome, scoreHint: (p.bestWave || 0) * 1000 + 100000, dist, origin: 'peer-played' });
    }
  }
  // 2) 全局精英池（仿真冠军）
  for (const item of (loadElitePool().items || [])) {
    const gs = JSON.stringify(item.genome);
    if (seenGenome.has(gs)) continue;
    seenGenome.add(gs);
    const itemMeta = {
      overrides: (item.tuning && item.tuning.overrides) || {}, tierOverrides: (item.tuning && item.tuning.tierOverrides) || {},
      disabled: (item.tuning && item.tuning.disabled) || {}, monsters: item.monsters || { overrides: {}, growth: {} }, rulesHash: item.rulesHash,
    };
    const dist = item.tuning ? versionDistance(cur, itemMeta) : 10;
    if (dist >= 1000) continue;
    results.push({ genome: item.genome, scoreHint: item.simScore || 0, dist, origin: item.isPlayedChampion ? 'peer-played' : 'elite-pool' });
  }
  results.sort((a, b) => (a.dist - b.dist) || (b.scoreHint - a.scoreHint));
  return results.slice(0, limit);
}

function idUsedInOtherVersion(versionKey, id) {
  if (!fs.existsSync(VERSIONS_DIR)) return false;
  for (const f of fs.readdirSync(VERSIONS_DIR).filter(f => f.endsWith('.json'))) {
    if (f === `${versionKey}.json`) continue;
    const d = readJsonSafe(path.join(VERSIONS_DIR, f), null);
    if (!d) continue;
    if ((d.played || []).some(p => p.id === id) || (d.untried || []).some(u => u.id === id)) return true;
  }
  return false;
}

/**
 * 把某条策略正式投入实战（由用户选择或 auto 模式自动选用时调用）：
 *  - 若该策略已在 played 永久档案中，只增加使用标记，不重复建条目
 *  - 若在 untried 未实战榜中：从 untried 移除（释放名额给新进化的策略），并**永久移入 played 档案**
 *  - 若是临时/外部传入的新 genome：同样登记进 played 永久档案
 */
export function registerBattleUse(versionKey, strategy, extraMeta = null) {
  const vf = versionFile(versionKey);
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = loadVersion(versionKey, extraMeta);
    const now = new Date().toISOString();
    let entry = null;

    // 先在 played 中找（按 id 或 genome 完全一致）
    entry = doc.played.find(p => p.id === strategy.id)
      || doc.played.find(p => JSON.stringify(p.genome) === JSON.stringify(strategy.genome));

    if (!entry) {
      // 从未实战榜移除（未实战 -> 实战晋升，腾出 Top10 位置）
      const uIdx = doc.untried.findIndex(u => u.id === strategy.id || JSON.stringify(u.genome) === JSON.stringify(strategy.genome));
      const untriedEntry = uIdx >= 0 ? doc.untried[uIdx] : strategy;
      if (uIdx >= 0) doc.untried.splice(uIdx, 1);

      // ID 在其它版本已存在时，为当前版本分配新 ID，保证全库 ID 唯一（便于 use/delete 精确定位）
      let entryId = strategy.id || untriedEntry.id || shortId('p');
      if (idUsedInOtherVersion(versionKey, entryId)) entryId = shortId('u');

      entry = {
        id: entryId,
        name: strategy.name || untriedEntry.name || `实战-${(strategy.id || 'new').slice(0, 6)}`,
        genome: strategy.genome || untriedEntry.genome,
        simScore: untriedEntry.simScore || strategy.simScore || 0,
        simMinWave: untriedEntry.simMinWave || 0,
        promotedFromUntried: uIdx >= 0,
        firstUsedAt: now,
        lastUsedAt: now,
        battleCount: 0,
        bestWave: 0,
        bestCoreHp: 0,
        bestTime: 0,
        bestKills: 0,
        totalRuns: 0,
        history: [],
      };
      doc.played.unshift(entry);
    } else {
      entry.lastUsedAt = now;
    }

    doc.updatedAt = now;
    writeJsonAtomic(vf, doc);
    return entry;
  }
  return null;
}

/**
 * 记录一次实战对局结果到 played 永久档案
 */
export function recordBattleResult(versionKey, strategyIdOrGenome, result) {
  const vf = versionFile(versionKey);
  const played = typeof strategyIdOrGenome === 'string';
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = loadVersion(versionKey);
    const entry = played
      ? doc.played.find(p => p.id === strategyIdOrGenome)
      : doc.played.find(p => JSON.stringify(p.genome) === JSON.stringify(strategyIdOrGenome));
    if (!entry) return null;
    const wave = Math.max(0, Math.round(result.wave || 0));
    entry.totalRuns = (entry.totalRuns || 0) + 1;
    entry.lastResultAt = new Date().toISOString();
    if (wave > (entry.bestWave || 0)) {
      entry.bestWave = wave;
      entry.bestWaveAt = new Date().toISOString();
      entry.bestCoreHp = result.coreHp || 0;
      entry.bestTime = result.time || 0;
      entry.bestKills = result.kills || 0;
    }
    entry.bestKills = Math.max(entry.bestKills || 0, result.kills || 0);
    entry.history.unshift({
      wave,
      coreHp: result.coreHp || 0,
      maxCoreHp: result.maxCoreHp || 150,
      time: Math.round(result.time || 0),
      kills: result.kills || 0,
      reason: result.reason || 'defeat',
      at: new Date().toISOString(),
    });
    entry.history = entry.history.slice(0, 20); // 每条策略保留最近 20 次实战明细
    doc.updatedAt = new Date().toISOString();
    writeJsonAtomic(vf, doc);
    return entry;
  }
  return null;
}

/**
 * 查找某策略（跨所有版本或限定版本），返回 { strategy, inPlayed, versionKey, doc }
 */
export function findStrategy(idOrPrefix, versionKey = null) {
  ensureDirs();
  const files = versionKey ? [versionFile(versionKey)] : fs.readdirSync(VERSIONS_DIR).filter(f => f.endsWith('.json')).map(f => path.join(VERSIONS_DIR, f));
  for (const f of files) {
    const doc = readJsonSafe(f, null);
    if (!doc) continue;
    for (const p of (doc.played || [])) {
      if (p.id === idOrPrefix || p.id.startsWith(idOrPrefix)) return { strategy: p, inPlayed: true, versionKey: doc.versionKey, doc };
    }
    for (const u of (doc.untried || [])) {
      if (u.id === idOrPrefix || u.id.startsWith(idOrPrefix)) return { strategy: u, inPlayed: false, versionKey: doc.versionKey, doc };
    }
  }
  return null;
}

/**
 * 手动删除策略：支持删除 played 永久档案（用户明确要求）或 untried 未实战榜
 */
export function deleteStrategy(idOrPrefix) {
  const found = findStrategy(idOrPrefix);
  if (!found) return { ok: false, error: `未找到 ID 为 "${idOrPrefix}" 的策略` };
  const { doc, strategy, inPlayed } = found;
  if (inPlayed) doc.played = doc.played.filter(p => p.id !== strategy.id);
  else doc.untried = doc.untried.filter(u => u.id !== strategy.id);
  doc.updatedAt = new Date().toISOString();
  writeJsonAtomic(versionFile(doc.versionKey), doc);
  return { ok: true, deletedId: strategy.id, wasPlayed: inPlayed, name: strategy.name };
}

/**
 * 自动模式选策略：优先返回当前版本实战永久档案里最强（bestWave 最高）的策略；若当前版本尚未有任何实战过的策略，返回 untried 榜一（以便投入实战并进入 played）。
 */
export function pickAutoStrategy(doc) {
  if (!doc) return null;
  if (doc.played && doc.played.length) {
    const best = doc.played.slice().sort((a, b) => (b.bestWave || 0) - (a.bestWave || 0) || (b.simScore || 0) - (a.simScore || 0))[0];
    return { strategy: best, isPlayed: true };
  }
  if (doc.untried && doc.untried.length) {
    return { strategy: doc.untried[0], isPlayed: false };
  }
  return null;
}
