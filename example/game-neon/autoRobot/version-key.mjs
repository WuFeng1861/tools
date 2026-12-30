/**
 * 版本指纹与配置摘要工具（无头与页面端通用）
 *
 * 版本指纹 v2 = hash(
 *   建筑调校  { overrides, tierOverrides, disabled }
 * + 怪物调校  { overrides(数值/寻路方式/拆建筑开关), growth(无尽成长曲线) }
 * + 规则源码  hash(js/config.js, utils.js, entities.js, game.js + autoRobot/brain.js)
 * )
 *
 * 任何一项变化（改建筑属性、改怪物属性/行为、改成长曲线、改游戏或大脑代码）都会得到新的版本指纹，
 * 机器人 / 进化器据此自动切换到新版本策略库。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
// 参与“规则源码指纹”的文件（顺序固定，保证哈希稳定）
const RULE_FILES = ['js/config.js', 'js/utils.js', 'js/entities.js', 'js/game.js', 'autoRobot/brain.js'];
let _rulesCache = { sig: '', hash: '' };

/** 计算游戏规则源码哈希（按 mtime+size 缓存，文件一变立即重算） */
export function computeRulesHash() {
  const stats = [];
  for (const rel of RULE_FILES) {
    try {
      const st = fs.statSync(path.join(GAME_DIR, rel));
      stats.push(`${rel}:${st.mtimeMs}:${st.size}`);
    } catch {
      stats.push(`${rel}:missing`);
    }
  }
  const sig = stats.join('|');
  if (_rulesCache.sig === sig && _rulesCache.hash) return _rulesCache.hash;
  const h = crypto.createHash('sha1');
  for (const rel of RULE_FILES) {
    h.update(rel + '\0');
    try { h.update(fs.readFileSync(path.join(GAME_DIR, rel))); } catch { h.update('missing'); }
  }
  const hash = h.digest('hex').slice(0, 10);
  _rulesCache = { sig, hash };
  return hash;
}

function sortKeys(val) {
  if (Array.isArray(val)) return val.map(sortKeys);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) out[k] = sortKeys(val[k]);
    return out;
  }
  return val;
}

export function normalizeTuningMeta(meta = {}) {
  // meta 来自页面 readMeta：{ towers, tier, enabledMap, overrides, tierOverrides, disabled }
  // 或来自快照 levelTowers + meta
  const overrides = meta.overrides || {};
  const tierOverrides = meta.tierOverrides || {};
  const disabled = {};
  if (meta.enabledMap && typeof meta.enabledMap === 'object') {
    for (const t of Object.keys(meta.enabledMap).sort()) if (!meta.enabledMap[t]) disabled[t] = true;
  } else if (meta.disabled) {
    for (const t of Object.keys(meta.disabled).sort()) if (meta.disabled[t]) disabled[t] = true;
  }
  return { overrides: sortKeys(overrides), tierOverrides: sortKeys(tierOverrides), disabled: sortKeys(disabled) };
}

// 规范化怪物调校覆盖与无尽成长曲线覆盖（过滤非法值、按 key 排序、最多 4 位小数）
export function normalizeMonsterMeta(meta = {}) {
  const m = (meta && typeof meta.monsters === 'object' && meta.monsters) || {};
  const ov = (m.overrides && typeof m.overrides === 'object' && !Array.isArray(m.overrides)) ? m.overrides : {};
  const gr = (m.growth && typeof m.growth === 'object' && !Array.isArray(m.growth)) ? m.growth : {};
  const overrides = {};
  for (const t of Object.keys(ov).sort()) {
    const fields = ov[t];
    if (!fields || typeof fields !== 'object') continue;
    const f = {};
    for (const k of Object.keys(fields).sort()) {
      const v = fields[k];
      if (v === null || v === undefined) continue;
      if (k === 'pathMode') { if (v === 'flow' || v === 'direct') f[k] = v; }
      else if (k === 'siege') f[k] = !!v;
      else if (Number.isFinite(Number(v))) f[k] = Math.round(Number(v) * 10000) / 10000;
    }
    if (Object.keys(f).length) overrides[t] = f;
  }
  const growth = {};
  for (const k of Object.keys(gr).sort()) {
    const v = Number(gr[k]);
    if (Number.isFinite(v) && v > 0) growth[k] = Math.round(v * 10000) / 10000;
  }
  return { overrides, growth };
}

/** 仅建筑部分的旧指纹（保留用于对比/排查；版本切换一律用 computeVersionKey） */
export function computeTuningOnlyKey(meta) {
  const str = JSON.stringify(normalizeTuningMeta(meta));
  return crypto.createHash('sha1').update(str).digest('hex').slice(0, 10);
}

export function computeVersionKey(meta = {}) {
  const tower = normalizeTuningMeta(meta);
  const monsters = normalizeMonsterMeta(meta);
  const rules = (meta && typeof meta.rulesHash === 'string' && meta.rulesHash) ? meta.rulesHash : computeRulesHash();
  const str = JSON.stringify({ v: 2, tower, monsters, rules });
  return crypto.createHash('sha1').update(str).digest('hex').slice(0, 10);
}

export function describeVersion(meta) {
  const norm = normalizeTuningMeta(meta);
  const mon = normalizeMonsterMeta(meta);
  const dis = Object.keys(norm.disabled);
  const modTowers = Object.keys(norm.overrides);
  const tierN = Object.keys(norm.tierOverrides).length;
  const parts = [];
  if (modTowers.length) parts.push(`改建筑:${modTowers.slice(0, 4).join(',')}${modTowers.length > 4 ? `等${modTowers.length}种` : ''}`);
  if (tierN) parts.push(`改倍率:${tierN}项`);
  parts.push(dis.length ? `禁用:${dis.join(',')}` : '全启用');
  const monTypes = Object.keys(mon.overrides);
  if (monTypes.length) {
    const fieldsN = monTypes.reduce((s, t) => s + Object.keys(mon.overrides[t]).length, 0);
    parts.push(`改怪物:${monTypes.slice(0, 3).join(',')}${monTypes.length > 3 ? `等${monTypes.length}种` : ''}(${fieldsN}项)`);
  }
  const gKeys = Object.keys(mon.growth);
  if (gKeys.length) parts.push(`改成长:${gKeys.length}项(${gKeys.slice(0, 3).join(',')}${gKeys.length > 3 ? '…' : ''})`);
  const rules = (meta && typeof meta.rulesHash === 'string' && meta.rulesHash) ? meta.rulesHash : computeRulesHash();
  parts.push(`规则:${rules.slice(0, 6)}`);
  return parts.join(' | ');
}

// 评估两版本之间的差异距离（用于跨版本相似热启动；仅在同规则源码下才可能 < 1000）
export function versionDistance(a, b) {
  const na = normalizeTuningMeta(a), nb = normalizeTuningMeta(b);
  let dist = 0;
  const types = new Set([...Object.keys(na.disabled), ...Object.keys(nb.disabled), ...Object.keys(na.overrides), ...Object.keys(nb.overrides)]);
  for (const t of types) {
    if (!!na.disabled[t] !== !!nb.disabled[t]) dist += 2.5; // 启停变化影响最大
    const oa = na.overrides[t] || {}, ob = nb.overrides[t] || {};
    for (const k of new Set([...Object.keys(oa), ...Object.keys(ob)])) {
      const va = Number(oa[k] ?? 0), vb = Number(ob[k] ?? 0);
      if (va !== vb) dist += Math.min(2, Math.abs(va - vb) / Math.max(1, Math.abs(va), Math.abs(vb)));
    }
  }
  for (const k of new Set([...Object.keys(na.tierOverrides), ...Object.keys(nb.tierOverrides)])) {
    if (Number(na.tierOverrides[k]) !== Number(nb.tierOverrides[k])) dist += 1.5;
  }
  // 怪物属性 / 寻路行为 / 成长曲线差异
  const ma = normalizeMonsterMeta(a), mb = normalizeMonsterMeta(b);
  for (const t of new Set([...Object.keys(ma.overrides), ...Object.keys(mb.overrides)])) {
    const oa = ma.overrides[t] || {}, ob = mb.overrides[t] || {};
    for (const k of new Set([...Object.keys(oa), ...Object.keys(ob)])) {
      if (k === 'pathMode' || k === 'siege') {
        if (oa[k] !== ob[k]) dist += 3;
      } else {
        const va = Number(oa[k] ?? 0), vb = Number(ob[k] ?? 0);
        if (va !== vb) dist += Math.min(2, Math.abs(va - vb) / Math.max(1, Math.abs(va), Math.abs(vb)));
      }
    }
  }
  for (const k of new Set([...Object.keys(ma.growth), ...Object.keys(mb.growth)])) {
    if (Number(ma.growth[k] ?? 0) !== Number(mb.growth[k] ?? 0)) dist += 2;
  }
  // 规则源码（游戏逻辑 / 怪物行为 / 大脑）不同的版本不互相迁移种子
  const ra = a && a.rulesHash, rb = b && b.rulesHash;
  if (ra && rb && ra !== rb) dist += 1000;
  return dist;
}
