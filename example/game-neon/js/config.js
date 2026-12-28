'use strict';

// ===================== 基础尺寸 =====================
const TILE = 40;
const COLS = 29;
const ROWS = 19;
const VIEW_W = COLS * TILE; // 1160
const VIEW_H = ROWS * TILE; // 760

const COLORS = {
  bg0: '#05081a', bg1: '#0a1028',
  grid: 'rgba(70,140,255,0.09)', gridMajor: 'rgba(70,140,255,0.18)',
  cyan: '#19e3ff', magenta: '#ff4fd8', lime: '#39ffa0', amber: '#ffb347', red: '#ff3b6b',
  violet: '#b06bff', blue: '#4f8cff', teal: '#3dffd6', yellow: '#ffe74a', orange: '#ff8c42', gold: '#ffcf40',
  steel: '#8aa3bd', ice: '#9be8ff', white: '#ffffff', text: '#cfe9ff', dim: '#6f8fb8',
};

// ===================== 防御建筑 =====================
const TOWERS = {
  pulse:    { name: '脉冲炮塔',   cat: 'attack',  cost: 50,  hp: 220, range: 150, dmg: 12, rate: 2.5, color: COLORS.lime,   desc: '高射速单体炮塔，造价低廉，是防线的基石。' },
  tesla:    { name: '特斯拉线圈', cat: 'attack',  cost: 90,  hp: 220, range: 135, dmg: 10, rate: 1.6, color: COLORS.yellow, chain: 3, chainRange: 110, desc: '释放闪电链，最多跳跃 {chain} 个目标，擅长清理成群的小型敌人。' },
  laser:    { name: '聚能激光',   cat: 'attack',  cost: 130, hp: 220, range: 190, dmg: 30, rate: 0,   color: COLORS.magenta, desc: '持续光束，无视护甲，对同一目标的伤害会不断递增。' },
  missile:  { name: '导弹巢',     cat: 'attack',  cost: 110, hp: 220, range: 240, dmg: 34, rate: 0.7, color: COLORS.amber,  splash: 60, desc: '远程追踪导弹，落点范围爆炸，优先打击最密集的敌群。' },
  cryo:     { name: '冷凝力场',   cat: 'control', cost: 60,  hp: 200, range: 125, dmg: 0,  rate: 0,   color: COLORS.ice,    slow: 0.40, desc: '力场内的敌人持续减速，多个力场可叠加（最高 80%）。' },
  emp:      { name: '电磁脉冲塔', cat: 'control', cost: 100, hp: 220, range: 150, dmg: 6,  rate: 0.5, color: COLORS.violet, stun: 1.3, desc: '每 {rate|interval} 秒释放脉冲，瘫痪范围内全部敌人并造成少量伤害。' },
  graviton: { name: '引力井',     cat: 'control', cost: 120, hp: 220, range: 140, dmg: 16, rate: 0.33, color: COLORS.orange, pull: 140, desc: '周期性把敌人拉向中心，对缓慢的重型敌人与 Boss 极为有效。' },
  shield:   { name: '护盾发生器', cat: 'defense', cost: 90,  hp: 240, range: 150, dmg: 0,  rate: 0,   color: COLORS.blue,   shield: 90, regen: 6, desc: '为核心与范围内的建筑提供护盾，脱战后自动再生。' },
  repair:   { name: '纳米维修站', cat: 'defense', cost: 80,  hp: 240, range: 135, dmg: 0,  rate: 0,   color: COLORS.teal,   heal: 6, heroHeal: 4, desc: '持续修复范围内受损的建筑，并同时治疗英雄。' },
  wall:     { name: '阻断墙',     cat: 'defense', cost: 15,  hp: 420, range: 0,   dmg: 0,    rate: 0,  color: COLORS.steel,  desc: '廉价的路障，用于延长怪物的进攻路线。' },
  // ---- 一次性陷阱：不占格、不挡路，用完即毁 ----
  bomb:     { name: '聚变炸弹',   cat: 'attack',  cost: 150, hp: 60,  range: 110, dmg: 4500, rate: 0,  color: COLORS.red,    trap: true, once: true, maxLvl: 1, fuse: 1.0, eliteCap: 0.50, bossCap: 0.25,
              desc: '部署 {fuse|num} 秒后引爆，对半径内所有敌人（含飞行）造成 {dmg|int} 点真实伤害。一次性：精英最多损失 {eliteCap|pct} 最大生命，泰坦 {bossCap|pct}。' },
  mine:     { name: '脉冲地雷',   cat: 'attack',  cost: 50,  hp: 60,  range: 62,  dmg: 3200, rate: 0,  color: '#ffd23f',    trap: true, once: true, arm: 16, trigger: 26, eliteCap: 0.12, bossCap: 0.04,
              desc: '埋设 {arm|int} 秒后武装，地面敌人踩中即引爆，造成 {dmg|int} 点真实伤害。飞行敌人无法触发。一次性：精英最多损失 {eliteCap|pct} 最大生命，泰坦 {bossCap|pct}。' },
  // ---- 百分比伤害：克制高血量敌人 ----
  rift:     { name: '裂解光束',   cat: 'attack',  cost: 150, hp: 220, range: 170, dmg: 0,    rate: 0.5, color: '#c6ff3d',   priority: true, pct: { normal: 0.02, elite: 0.01, boss: 0.004 },
              desc: '按目标最大生命百分比造成真实伤害：普通 {pct.normal|pct}、精英 {pct.elite|pct}、泰坦 {pct.boss|pct}。优先锁定精英与泰坦，无视护甲。' },
  // ---- 手动武器：不自动索敌，由玩家指定落点，按 cd 冷却 ----
  execute:  { name: '处决者',     cat: 'attack',  cost: 240, hp: 220, range: 190, dmg: 0,  color: COLORS.white, manual: true, cd: 30, blast: 46, exec: { elite: 0.28, boss: 0.07 },
              desc: '轨道处决炮：点击选中后再左键点击射程内的位置实施打击，落点范围内的普通敌人直接秒杀，精英与泰坦改为承受其最大生命 {exec.elite|pct} / {exec.boss|pct} 的真实伤害。冷却 {cd|int} 秒（升级可缩短），部署后需先充能，打空不消耗冷却。' },
};
const TOWER_ORDER = ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'rift', 'execute'];
// 建造栏热键：前 10 个为数字键，之后依次为 Z C V B
const BUILD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'z', 'c', 'v', 'b'];
// 各攻击塔的索敌模式（缺省为 'first'）
const TARGET_MODE = { missile: 'cluster', rift: 'heavy' };

// 建筑说明里的数值占位符：{dmg} 直接显示；{dmg|int} 取整；{fuse|num} 去掉多余的 0；{pct.normal|pct} 按百分比；{rate|interval} 显示 1 / 值（秒）
// 说明文字跟随当前数值（含玩家在「建筑属性设置」中的修改），避免调参后提示与实际不符
function fmtTuning(v, mode) {
  if (mode === 'pct') return `${parseFloat((v * 100).toFixed(2))}%`;
  if (mode === 'int') return String(Math.round(v));
  if (mode === 'interval') return fmtTuning(1 / v, 'num');
  return String(parseFloat(Number(v).toFixed(2)));
}
function tv(def, expr) {
  const [path, mode] = expr.split('|');
  const v = path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), def);
  return v == null ? '?' : fmtTuning(v, mode);
}
function towerDesc(type) {
  return TOWERS[type].desc.replace(/\{([\w.]+)(?:\|(\w+))?\}/g, (m, path, mode) => tv(TOWERS[type], mode ? `${path}|${mode}` : path));
}

// ===================== 建筑数值调校 =====================
// 上表为默认值；玩家在「建筑属性设置」页面修改的数值保存在本地（只存与默认值不同的字段），启动时自动套用，并可通过 JSON 导入 / 导出
const TOWER_DEFAULTS = JSON.parse(JSON.stringify(TOWERS));
// 可调字段：键为建筑定义中的属性名（嵌套属性用点号，如 pct.normal）；pct = 按百分比显示与录入
const TUNING_FIELDS = {
  cost:         { label: '造价',         unit: '能量' },
  hp:           { label: '耐久',         unit: '' },
  range:        { label: '射程 / 范围',  unit: 'px' },
  dmg:          { label: '伤害',         unit: '' },
  rate:         { label: '射速',         unit: '发/秒', step: 0.05 },
  cd:           { label: '冷却',         unit: '秒' },
  blast:        { label: '落点半径',     unit: 'px' },
  chain:        { label: '连锁目标',     unit: '个' },
  chainRange:   { label: '连锁距离',     unit: 'px' },
  splash:       { label: '爆炸半径',     unit: 'px' },
  slow:         { label: '减速',         unit: '%', pct: true },
  stun:         { label: '眩晕时长',     unit: '秒', step: 0.1 },
  pull:         { label: '拉扯距离',     unit: 'px' },
  shield:       { label: '护盾总量',     unit: '' },
  regen:        { label: '护盾再生',     unit: '/秒', step: 0.5 },
  heal:         { label: '修复建筑',     unit: '/秒', step: 0.5 },
  heroHeal:     { label: '治疗英雄',     unit: '/秒', step: 0.5 },
  fuse:         { label: '引爆倒计时',   unit: '秒', step: 0.5 },
  arm:          { label: '布设时间',     unit: '秒' },
  trigger:      { label: '触发半径',     unit: 'px' },
  'pct.normal': { label: '普通敌人',     unit: '% 最大生命', pct: true },
  'pct.elite':  { label: '精英',         unit: '% 最大生命', pct: true },
  'pct.boss':   { label: '泰坦',         unit: '% 最大生命', pct: true },
  'exec.elite': { label: '精英',         unit: '% 最大生命', pct: true },
  'exec.boss':  { label: '泰坦',         unit: '% 最大生命', pct: true },
  eliteCap:     { label: '精英伤害上限', unit: '% 最大生命', pct: true },
  bossCap:      { label: '泰坦伤害上限', unit: '% 最大生命', pct: true },
};
const TowerTuning = {
  KEY: 'neonBastionTowerTuning_v1',
  FORMAT: 'neon-bastion-tower-tuning',
  overrides: {}, // { 建筑id: { '字段名': 值 } }，只含与默认值不同的字段
  tierOverrides: {}, // { '组.等级': 值 } 全局升级倍率中与默认值不同的项
  _fields: null,
  read(def, key) { return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), def); },
  write(def, key, v) {
    const p = key.split('.');
    let o = def;
    for (let i = 0; i < p.length - 1; i++) o = o[p[i]];
    o[p[p.length - 1]] = v;
  },
  // 某建筑可调的字段：默认定义里默认值不为 0 的数值字段（引擎不使用默认为 0 的字段，如辅助塔的伤害）
  fields(type) {
    if (!this._fields) {
      this._fields = {};
      for (const t in TOWER_DEFAULTS) {
        const list = [];
        for (const key in TUNING_FIELDS) {
          const v = this.read(TOWER_DEFAULTS[t], key);
          if (typeof v === 'number' && v !== 0) list.push(key);
        }
        this._fields[t] = list;
      }
    }
    return this._fields[type] || [];
  },
  get(type, key) { return this.read(TOWERS[type], key); },
  def(type, key) { return this.read(TOWER_DEFAULTS[type], key); },
  isChanged(type, key) {
    const o = this.overrides[type];
    return !!(o && Object.prototype.hasOwnProperty.call(o, key));
  },
  // 录入值 → 合法数值（非负、最多 4 位小数）；无效返回 null
  normalize(v) {
    v = Number(v);
    if (!Number.isFinite(v) || v < 0) return null;
    return Math.round(v * 10000) / 10000;
  },
  set(type, key, value) {
    const v = this.normalize(value);
    if (v === null || !this.fields(type).includes(key)) return false;
    const o = this.overrides[type] || (this.overrides[type] = {});
    if (v === this.def(type, key)) delete o[key]; else o[key] = v;
    this._clean(type);
    this.write(TOWERS[type], key, v);
    this.save();
    return true;
  },
  resetField(type, key) {
    const o = this.overrides[type];
    if (o) { delete o[key]; this._clean(type); }
    this.write(TOWERS[type], key, this.def(type, key));
    this.save();
  },
  resetTower(type) { delete this.overrides[type]; this.applyTower(type); this.save(); },
  resetAll() { this.overrides = {}; this.tierOverrides = {}; this.apply(); this.save(); },
  _clean(type) { const o = this.overrides[type]; if (o && !Object.keys(o).length) delete this.overrides[type]; },
  // ---------- 全局升级倍率（TIER 原地更新，所有引用处自动生效） ----------
  tierGet(key) { const f = TIER_FIELDS[key]; return TIER[f.group][f.idx]; },
  tierDef(key) { return TIER_FIELDS[key].def; },
  tierChanged(key) { return Object.prototype.hasOwnProperty.call(this.tierOverrides, key); },
  tierNormalize(key, v) {
    const f = TIER_FIELDS[key];
    if (!f || v === null || v === '' || typeof v === 'boolean') return null;
    v = Number(v);
    if (!Number.isFinite(v) || v < 0) return null;
    if (f.group !== 'cost' && v <= 0) return null; // 属性倍率必须大于 0；费用倍率允许为 0（免费升级）
    return Math.round(v * 10000) / 10000;
  },
  setTier(key, value) {
    const v = this.tierNormalize(key, value);
    if (v === null) return false;
    if (v === TIER_FIELDS[key].def) delete this.tierOverrides[key]; else this.tierOverrides[key] = v;
    this.applyTier();
    this.save();
    return true;
  },
  resetTierField(key) { delete this.tierOverrides[key]; this.applyTier(); this.save(); },
  resetTier() { this.tierOverrides = {}; this.applyTier(); this.save(); },
  applyTier() {
    for (const g in TIER_DEFAULTS) {
      const cur = TIER[g], def = TIER_DEFAULTS[g];
      for (let i = 0; i < def.length; i++) cur[i] = def[i];
    }
    for (const key in this.tierOverrides) {
      const f = TIER_FIELDS[key];
      if (f) TIER[f.group][f.idx] = this.tierOverrides[key];
    }
  },
  tierSnapshot() {
    const out = {};
    for (const g in TIER_DEFAULTS) out[g] = TIER[g].slice();
    return out;
  },
  _importTierField(next, key, raw) {
    if (!TIER_FIELDS[key]) return false;
    const v = this.tierNormalize(key, raw);
    if (v === null) return false;
    if (v === TIER_FIELDS[key].def) delete next[key]; else next[key] = v;
    return true;
  },
  // 默认值 ⊕ 修改项 → TOWERS（原地更新，保持已有建筑持有的 def 引用有效）
  applyTower(type) {
    const d = TOWER_DEFAULTS[type], o = this.overrides[type];
    for (const key in d) {
      if (d[key] && typeof d[key] === 'object') Object.assign(TOWERS[type][key], d[key]);
      else TOWERS[type][key] = d[key];
    }
    if (o) for (const key in o) this.write(TOWERS[type], key, o[key]);
  },
  apply() { for (const type in TOWER_DEFAULTS) this.applyTower(type); this.applyTier(); },
  changedCount() {
    let n = Object.keys(this.tierOverrides).length;
    for (const t in this.overrides) n += Object.keys(this.overrides[t]).length;
    return n;
  },
  // 完整快照：所有可调字段的当前值（分享给他人时不受对方默认值差异影响）
  snapshot() {
    const out = {};
    for (const type in TOWER_DEFAULTS) {
      const o = out[type] = {};
      for (const key of this.fields(type)) o[key] = this.get(type, key);
    }
    return out;
  },
  exportData() {
    return {
      format: this.FORMAT, version: 2, exportedAt: new Date().toISOString(),
      towers: this.snapshot(), tier: this.tierSnapshot(),
      changes: JSON.parse(JSON.stringify(this.overrides)), tierChanges: { ...this.tierOverrides },
    };
  },
  // 解析导入内容并整体替换当前修改：优先使用完整快照 towers / tier，其次差量 changes / tierChanges，
  // 也接受 { 建筑id: { 字段: 值 } } 的裸格式。只接收已知的建筑、倍率组与字段；与默认值相同的项不计入修改
  importData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const tierObj = data.tier && typeof data.tier === 'object' && !Array.isArray(data.tier) ? data.tier : null;
    const tierDiff = data.tierChanges && typeof data.tierChanges === 'object' && !Array.isArray(data.tierChanges) ? data.tierChanges : null;
    let src = null, bare = false;
    if (data.towers && typeof data.towers === 'object') src = data.towers;
    else if (data.changes && typeof data.changes === 'object') src = data.changes;
    else if (!data.format && !tierObj && !tierDiff) { src = data; bare = true; }
    if (!src && !tierObj && !tierDiff) return null;
    const next = {}, touched = [];
    let applied = 0, ignored = 0, known = 0;
    if (src) {
      for (const type in src) {
        const vals = src[type];
        if (!TOWER_DEFAULTS[type] || !vals || typeof vals !== 'object') { ignored += vals && typeof vals === 'object' ? Object.keys(vals).length : 1; continue; }
        known++;
        const fields = this.fields(type);
        for (const key in vals) {
          const v = this.normalize(vals[key]);
          if (!fields.includes(key) || v === null) { ignored++; continue; }
          if (v === this.def(type, key)) continue;
          const o = next[type] || (next[type] = {});
          o[key] = v;
          applied++;
        }
        if (next[type]) touched.push(type);
      }
    }
    // 裸格式中连一个已知建筑都没有：判定为无法识别的内容，不改动当前配置
    if (bare && !known) return null;
    const nextTier = {};
    if (tierObj) {
      for (const g in tierObj) {
        if (!TIER_GROUPS[g]) { ignored++; continue; }
        const vals = tierObj[g];
        if (Array.isArray(vals)) {
          for (let L = 2; L <= 5; L++) {
            const f = TIER_FIELDS[g + '.' + L];
            if (f.idx < vals.length && vals[f.idx] !== undefined && !this._importTierField(nextTier, g + '.' + L, vals[f.idx])) ignored++;
          }
        } else if (vals && typeof vals === 'object') {
          for (const L in vals) if (!this._importTierField(nextTier, g + '.' + L, vals[L])) ignored++;
        } else ignored++;
      }
    }
    if (tierDiff) for (const key in tierDiff) if (!this._importTierField(nextTier, key, tierDiff[key])) ignored++;
    const tierCount = Object.keys(nextTier).length;
    this.overrides = next;
    this.tierOverrides = nextTier;
    this.apply();
    this.save();
    return { applied: applied + tierCount, ignored, towers: touched, tierCount };
  },
  save() {
    try { localStorage.setItem(this.KEY, JSON.stringify({ towers: this.overrides, tier: this.tierOverrides })); } catch (e) { /* 无痕模式等 */ }
  },
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(this.KEY));
      if (d && typeof d === 'object' && !Array.isArray(d)) {
        // 新版存档 { towers, tier } 存的都是差量表；旧版存档是直接的建筑差量表 { 建筑id: { 字段: 值 } }
        const data = d.towers || d.tier
          ? { changes: d.towers && typeof d.towers === 'object' ? d.towers : {}, tierChanges: d.tier && typeof d.tier === 'object' ? d.tier : {} }
          : { changes: d };
        if (!this.importData(data)) this.apply();
        return;
      }
    } catch (e) { /* 忽略损坏的数据 */ }
    this.apply();
  },
};
const CAT_NAMES = { attack: '攻击', defense: '防御', control: '控制' };
const CAT_COLORS = { attack: '#ff4fd8', defense: '#4f8cff', control: '#b06bff' };

// 升级倍率（索引 = 等级 - 1）。战役最高 3 级，无尽模式最高 5 级
// 默认值可被「建筑属性设置 → 全局 · 升级倍率」修改；TIER 原地更新，保证所有引用处自动生效
const TIER_DEFAULTS = {
  stat: [1, 1.7, 2.9, 4.6, 7.2],      // 伤害 / 护盾 / 治疗 / 拉扯 / 护盾再生
  range: [1, 1.12, 1.25, 1.36, 1.46], // 射程 / 范围
  rate: [1, 1.15, 1.3, 1.42, 1.54],   // 射速；处决者冷却按此缩短
  hp: [1, 1.6, 2.4, 3.4, 4.8],        // 建筑耐久
  cost: [0.8, 1.4, 2.0, 3.0],         // 升至 2 / 3 / 4 / 5 级的费用 = 造价 × 倍率
};
const TIER = JSON.parse(JSON.stringify(TIER_DEFAULTS));
const TIER_GROUPS = {
  stat:  { name: '主属性倍率',   desc: '伤害 / 护盾 / 治疗 / 拉扯 / 护盾再生' },
  range: { name: '射程倍率',     desc: '射程 / 范围' },
  rate:  { name: '射速倍率',     desc: '射速；处决者冷却按此缩短' },
  hp:    { name: '耐久倍率',     desc: '建筑耐久' },
  cost:  { name: '升级费用倍率', desc: '升至该等级的花费 = 造价 × 倍率' },
};
// 可调的全局升级倍率字段：键为 "组.等级"（2 ~ 5 级；cost 组的等级指“升至该等级”）
const TIER_FIELDS = {};
for (const g in TIER_GROUPS) {
  for (let L = 2; L <= 5; L++) {
    const idx = g === 'cost' ? L - 2 : L - 1;
    TIER_FIELDS[g + '.' + L] = { group: g, level: L, idx, def: TIER_DEFAULTS[g][idx] };
  }
}
const MAX_LVL = 3;
function upgradeCost(def, lvl) {
  return Math.round((def.cost * TIER.cost[lvl - 1]) / 5) * 5;
}
TowerTuning.load();

// ===================== 敌人 =====================
const ENEMIES = {
  crawler: { name: '爬行体', hp: 42,   speed: 55,  r: 11, bounty: 6,   coreDmg: 5,  armor: 0,  color: '#ff3b6b' },
  runner:  { name: '疾影',   hp: 26,   speed: 115, r: 9,  bounty: 6,   coreDmg: 5,  armor: 0,  color: '#ff8c42' },
  tank:    { name: '重甲兽', hp: 280,  speed: 32,  r: 16, bounty: 18,  coreDmg: 12, armor: 6,  color: '#c93a8c', contact: 14 },
  flyer:   { name: '浮游刺', hp: 52,   speed: 72,  r: 10, bounty: 8,   coreDmg: 5,  armor: 0,  color: '#b06bff', fly: true },
  bomber:  { name: '自爆虫', hp: 38,   speed: 88,  r: 10, bounty: 8,   coreDmg: 10, armor: 0,  color: '#ffd23f', explode: 34, explodeR: 80, chaseR: 230 },
  healer:  { name: '修复者', hp: 95,   speed: 46,  r: 12, bounty: 14,  coreDmg: 5,  armor: 0,  color: '#ff6ef5', heal: 12, healR: 110, healEvery: 1 },
  hunter:  { name: '猎杀者', hp: 75,   speed: 98,  r: 11, bounty: 10,  coreDmg: 5,  armor: 0,  color: '#ff2a2a', chaseR: 260, contact: 14 },
  ravager: { name: '掠夺者', hp: 190,  speed: 48,  r: 14, bounty: 16,  coreDmg: 10, armor: 2,  color: '#ff4d4d', bldDmg: 22, bldRange: 52, contact: 10 },
  boss:    { name: '泰坦',   hp: 2600, speed: 24,  r: 26, bounty: 250, coreDmg: 30, armor: 12, color: '#ff2255', stunRes: 0.75, bldDmg: 60, bldRange: 70, summonEvery: 8, summon: 3, contact: 25 },
};

// DNF 风格多管 Boss 血条配置
const BOSS_BAR_UNIT = 1500; // 每管血量
const BOSS_BAR_COLORS = [
  ['#ff2255', '#ff6b8b'], // 第 1 管（最终管）：绯红
  ['#ff3db4', '#ff8ad8'], // 第 2 管：品红
  ['#9d4dff', '#cfa1ff'], // 第 3 管：电紫
  ['#2979ff', '#7ab0ff'], // 第 4 管：钴蓝
  ['#00d4ff', '#82f0ff'], // 第 5 管：霓虹青
  ['#20e58a', '#8affca'], // 第 6 管：翠绿
  ['#ffaa1d', '#ffe082'], // 第 7 管：炽橙
  ['#ffe347', '#fff8b8'], // 第 8+ 管：灿金
];

// ===================== 精英 =====================
// 精英 = 携带免疫词条的强化敌人（Boss 不会成为精英）：生命与赏金大幅提升，可免疫 1~3 种控制
const ELITE = {
  color: COLORS.gold,
  hpMul: [2.6, 3.2, 3.8],           // 按词条数量
  bountyMul: 4,
  sizeMul: 1.22,
  endlessFrom: 8,                   // 无尽模式开始出现的波数
  chanceMax: 3,                     // 每波保底精英数量上限
  chance: 0.05, chanceCap: 0.10, chanceStep: 0.0015,   // 额外随机概率随波数提升并封顶（后期约 1/7 为精英）
  doubleFrom: 20, doubleChance: 0.35,                 // 自此波起可能带有双词条
  tripleFrom: 35, tripleChance: 0.12,                 // 自此波起可能带有三词条
};
const ELITE_AFFIXES = {
  slow: { name: '免疫减速', glyph: '韧', color: COLORS.orange },
  stun: { name: '免疫眩晕', glyph: '霸', color: COLORS.violet },
  pull: { name: '免疫拉扯', glyph: '锚', color: COLORS.blue },
};

// ===================== 英雄 =====================
const HERO = {
  hp: 100, speed: 230, dmg: 10, rate: 7, boltSpeed: 720, boltLife: 0.75, r: 13,
  autoAimRange: 300,
  dashCd: 2.5, dashDist: 170, dashDur: 0.16,
  novaCd: 8, novaR: 150, novaDmg: 35, novaPush: 140,
  regen: 4, regenDelay: 3, respawn: 6,
  upgradeCost: [80, 140, 220], maxLevel: 4, endlessMaxLevel: 10,
};

// ===================== 关卡 =====================
// 波次组：类型, 数量, 间隔秒, 传送门('all' 轮流 / 序号), 延迟秒
const g = (type, count, gap, portal = 'all', delay = 0) => ({ type, count, gap, portal, delay });
function rect(x, y, w, h) {
  const out = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out.push([x + i, y + j]);
  return out;
}

const LEVELS = [
  {
    name: '首次接触', sub: 'SECTOR 01', desc: '东西两侧出现裂隙。熟悉英雄操作，建立第一道防线。',
    energy: 180, coreHP: 100, hpMul: 1.0, waveScale: 0.12, bountyMul: 1.0, prep: 30, interPrep: 15,
    towers: ['pulse', 'cryo', 'repair', 'wall'],
    portals: [{ x: 0, y: 9, side: 'left' }, { x: 28, y: 9, side: 'right' }],
    obstacles: [],
    waves: [
      [g('crawler', 8, 0.9)],
      [g('crawler', 10, 0.8), g('runner', 4, 0.6, 'all', 5)],
      [g('runner', 8, 0.5), g('crawler', 8, 0.8, 'all', 3)],
      [g('tank', 2, 3, 'all', 2), g('crawler', 12, 0.6)],
      [g('crawler', 14, 0.5), g('runner', 8, 0.45, 'all', 4), g('tank', 3, 2.5, 'all', 6)],
    ],
  },
  {
    name: '四面楚歌', sub: 'SECTOR 02', desc: '四个方向同时出现裂隙，浮游刺与自爆虫登场。',
    energy: 240, coreHP: 100, hpMul: 1.15, waveScale: 0.13, bountyMul: 1.05, prep: 30, interPrep: 14,
    towers: ['pulse', 'tesla', 'missile', 'cryo', 'shield', 'repair', 'wall'],
    portals: [
      { x: 0, y: 9, side: 'left' }, { x: 28, y: 9, side: 'right' },
      { x: 14, y: 0, side: 'top' }, { x: 14, y: 18, side: 'bottom' },
    ],
    obstacles: [...rect(6, 3, 2, 2), ...rect(21, 3, 2, 2), ...rect(6, 14, 2, 2), ...rect(21, 14, 2, 2)],
    waves: [
      [g('crawler', 10, 0.8)],
      [g('crawler', 12, 0.7), g('runner', 6, 0.5, 'all', 4)],
      [g('flyer', 6, 0.8), g('crawler', 10, 0.7, 'all', 2)],
      [g('runner', 12, 0.4), g('tank', 3, 2.5, 'all', 5)],
      [g('bomber', 6, 1.2), g('crawler', 12, 0.6, 'all', 3)],
      [g('tank', 4, 2, 'all'), g('flyer', 8, 0.7, 'all', 4)],
      [g('healer', 2, 2), g('crawler', 16, 0.5, 'all', 1), g('runner', 10, 0.4, 'all', 6)],
      [g('tank', 5, 1.8), g('bomber', 8, 1, 'all', 3), g('flyer', 10, 0.6, 'all', 8), g('runner', 12, 0.35, 'all', 12)],
    ],
  },
  {
    name: '废墟战线', sub: 'SECTOR 03', desc: '利用废墟构造迂回路线。猎杀者会穿越迷宫追击英雄，免疫控制的精英敌人首次登场。',
    energy: 300, coreHP: 120, hpMul: 1.35, waveScale: 0.14, bountyMul: 1.1, prep: 30, interPrep: 14,
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'shield', 'repair', 'wall', 'bomb'],
    // 自第 from 波起按 chance 概率生成精英，每波至少 min 个；double 为双词条概率
    elite: { from: 7, chance: 0.06, min: 1 },
    portals: [
      { x: 0, y: 9, side: 'left' }, { x: 28, y: 4, side: 'right' }, { x: 28, y: 14, side: 'right' },
      { x: 6, y: 0, side: 'top' }, { x: 22, y: 18, side: 'bottom' },
    ],
    obstacles: [
      ...rect(8, 4, 4, 1), ...rect(8, 4, 1, 4),
      ...rect(17, 14, 4, 1), ...rect(20, 11, 1, 4),
      ...rect(18, 2, 1, 3), ...rect(10, 13, 1, 3),
    ],
    waves: [
      [g('crawler', 14, 0.6), g('flyer', 6, 0.8, 'all', 3)],
      [g('hunter', 4, 1.5), g('crawler', 10, 0.6, 'all', 2)],
      [g('runner', 16, 0.35), g('tank', 4, 2, 'all', 4)],
      [g('ravager', 3, 2), g('bomber', 8, 0.9, 'all', 4)],
      [g('flyer', 14, 0.5), g('healer', 2, 3), g('crawler', 14, 0.5, 'all', 2)],
      [g('tank', 6, 1.6), g('hunter', 6, 1.2, 'all', 5)],
      [g('ravager', 5, 1.6), g('runner', 16, 0.3, 'all', 3), g('healer', 3, 2, 'all', 1)],
      [g('bomber', 12, 0.7), g('flyer', 12, 0.5, 'all', 5), g('tank', 5, 1.5, 'all', 8)],
      [g('hunter', 8, 1), g('ravager', 4, 1.5, 'all', 4), g('healer', 3, 2, 'all', 2), g('crawler', 20, 0.4, 'all', 6)],
      [g('boss', 1, 0), g('tank', 4, 2, 'all', 6), g('runner', 12, 0.4, 'all', 10), g('healer', 3, 3, 'all', 8)],
    ],
  },
  {
    name: '虫潮', sub: 'SECTOR 04', desc: '漫天的浮游刺与猎杀者。引力井可以克制它们的速度，裂解光束专拆精英。',
    energy: 360, coreHP: 120, hpMul: 1.55, waveScale: 0.15, bountyMul: 1.15, prep: 30, interPrep: 13,
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'graviton', 'shield', 'repair', 'wall', 'rift'],
    elite: { from: 4, chance: 0.08, min: 1, double: 0.2 },
    portals: [
      { x: 0, y: 5, side: 'left' }, { x: 0, y: 13, side: 'left' },
      { x: 28, y: 5, side: 'right' }, { x: 28, y: 13, side: 'right' },
      { x: 14, y: 0, side: 'top' }, { x: 14, y: 18, side: 'bottom' },
    ],
    obstacles: [...rect(11, 6, 7, 1), ...rect(11, 12, 7, 1)],
    waves: [
      [g('flyer', 10, 0.6), g('crawler', 12, 0.6, 'all', 2)],
      [g('hunter', 6, 1), g('runner', 12, 0.35, 'all', 3)],
      [g('bomber', 10, 0.8), g('flyer', 10, 0.5, 'all', 4)],
      [g('tank', 6, 1.5), g('healer', 3, 2), g('crawler', 18, 0.45, 'all', 2)],
      [g('ravager', 6, 1.4), g('hunter', 6, 1, 'all', 5)],
      [g('flyer', 20, 0.35), g('bomber', 10, 0.8, 'all', 6)],
      [g('boss', 1, 0), g('healer', 3, 3), g('flyer', 12, 0.5, 'all', 5)],
      [g('runner', 24, 0.25), g('tank', 8, 1.3, 'all', 6)],
      [g('ravager', 8, 1.2), g('hunter', 8, 0.9, 'all', 4), g('healer', 4, 2, 'all', 2)],
      [g('bomber', 16, 0.6), g('flyer', 18, 0.4, 'all', 5), g('tank', 8, 1.2, 'all', 8)],
      [g('hunter', 12, 0.7), g('ravager', 8, 1.2, 'all', 6), g('healer', 5, 2)],
      [g('boss', 2, 8), g('flyer', 24, 0.3, 'all', 4), g('tank', 10, 1, 'all', 10), g('runner', 20, 0.25, 'all', 14)],
    ],
  },
  {
    name: '能量风暴', sub: 'SECTOR 05', desc: '掠夺者成群结队，会撕咬沿途的建筑。维修与护盾缺一不可，地雷可布下死亡陷阱。',
    energy: 420, coreHP: 160, hpMul: 1.75, waveScale: 0.16, bountyMul: 1.2, prep: 30, interPrep: 12,
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'rift'],
    elite: { from: 3, chance: 0.08, min: 2, double: 0.3 },
    portals: [
      { x: 0, y: 9, side: 'left' }, { x: 28, y: 9, side: 'right' },
      { x: 7, y: 0, side: 'top' }, { x: 21, y: 0, side: 'top' },
      { x: 7, y: 18, side: 'bottom' }, { x: 21, y: 18, side: 'bottom' },
    ],
    obstacles: [
      ...rect(5, 4, 2, 2), ...rect(22, 4, 2, 2), ...rect(5, 13, 2, 2), ...rect(22, 13, 2, 2),
      ...rect(9, 9, 2, 1), ...rect(18, 9, 2, 1),
    ],
    waves: [
      [g('crawler', 16, 0.5), g('flyer', 8, 0.6, 'all', 4)],
      [g('ravager', 5, 1.4), g('runner', 16, 0.3, 'all', 3)],
      [g('hunter', 10, 0.8), g('healer', 3, 2), g('bomber', 8, 0.9, 'all', 5)],
      [g('tank', 6, 1.4), g('flyer', 12, 0.45, 'all', 4), g('crawler', 12, 0.5, 'all', 2)],
      [g('boss', 1, 0), g('healer', 3, 3), g('runner', 16, 0.3, 'all', 6)],
      [g('bomber', 16, 0.7), g('hunter', 10, 0.8, 'all', 5), g('tank', 8, 1.2, 'all', 10)],
      [g('flyer', 24, 0.3), g('ravager', 8, 1.1, 'all', 6)],
      [g('tank', 10, 1.2), g('healer', 4, 2), g('crawler', 24, 0.35, 'all', 3)],
      [g('runner', 28, 0.22), g('hunter', 12, 0.7, 'all', 6)],
      [g('ravager', 10, 1), g('bomber', 16, 0.6, 'all', 5), g('flyer', 20, 0.35, 'all', 8)],
      [g('boss', 1, 0), g('healer', 4, 2, 'all', 4), g('tank', 12, 1, 'all', 6)],
      [g('hunter', 16, 0.6), g('flyer', 24, 0.3, 'all', 4), g('crawler', 24, 0.35, 'all', 8)],
      [g('tank', 12, 1), g('ravager', 10, 1, 'all', 5), g('healer', 5, 2), g('runner', 24, 0.25, 'all', 10)],
      [g('boss', 2, 14), g('healer', 5, 2, 'all', 3), g('hunter', 16, 0.6, 'all', 6), g('flyer', 24, 0.3, 'all', 12), g('tank', 12, 1, 'all', 16)],
    ],
  },
  {
    name: '终焉之门', sub: 'SECTOR 06', desc: '八处裂隙同时开启，泰坦军团倾巢而出。守住最后的堡垒。',
    energy: 480, coreHP: 200, hpMul: 2.1, waveScale: 0.18, bountyMul: 1.25, prep: 35, interPrep: 12,
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'rift', 'execute'],
    elite: { from: 2, chance: 0.10, min: 2, double: 0.35 },
    portals: [
      { x: 0, y: 4, side: 'left' }, { x: 0, y: 14, side: 'left' },
      { x: 28, y: 4, side: 'right' }, { x: 28, y: 14, side: 'right' },
      { x: 6, y: 0, side: 'top' }, { x: 22, y: 0, side: 'top' },
      { x: 6, y: 18, side: 'bottom' }, { x: 22, y: 18, side: 'bottom' },
    ],
    obstacles: [
      ...rect(10, 6, 3, 1), ...rect(16, 6, 3, 1),
      ...rect(10, 12, 3, 1), ...rect(16, 12, 3, 1),
      ...rect(10, 7, 1, 5), ...rect(18, 7, 1, 5),
    ],
    waves: [
      [g('crawler', 20, 0.4), g('flyer', 10, 0.5, 'all', 4)],
      [g('hunter', 12, 0.7), g('runner', 20, 0.25, 'all', 3)],
      [g('ravager', 8, 1), g('bomber', 12, 0.7, 'all', 4), g('healer', 3, 2)],
      [g('tank', 10, 1.1), g('flyer', 18, 0.35, 'all', 5)],
      [g('boss', 1, 0), g('healer', 4, 2), g('crawler', 24, 0.35, 'all', 5)],
      [g('bomber', 20, 0.5), g('hunter', 14, 0.6, 'all', 6), g('tank', 10, 1, 'all', 10)],
      [g('flyer', 30, 0.25), g('ravager', 10, 1, 'all', 6)],
      [g('runner', 32, 0.2), g('healer', 5, 2), g('hunter', 14, 0.6, 'all', 4)],
      [g('boss', 2, 12), g('tank', 12, 1, 'all', 6), g('flyer', 24, 0.3, 'all', 10)],
      [g('ravager', 12, 0.9), g('bomber', 20, 0.5, 'all', 5), g('healer', 5, 2)],
      [g('hunter', 18, 0.5), g('flyer', 28, 0.25, 'all', 5), g('runner', 24, 0.22, 'all', 8)],
      [g('tank', 14, 0.9), g('healer', 6, 2), g('crawler', 30, 0.3, 'all', 3)],
      [g('boss', 3, 10), g('ravager', 12, 0.9, 'all', 5), g('hunter', 16, 0.55, 'all', 8)],
      [g('bomber', 24, 0.45), g('flyer', 30, 0.25, 'all', 4), g('tank', 14, 0.9, 'all', 10)],
      [g('runner', 36, 0.18), g('healer', 6, 2), g('ravager', 14, 0.8, 'all', 6), g('hunter', 18, 0.5, 'all', 10)],
      [g('boss', 3, 10), g('healer', 6, 2, 'all', 4), g('tank', 16, 0.9, 'all', 8), g('flyer', 30, 0.25, 'all', 12), g('hunter', 20, 0.5, 'all', 16)],
    ],
  },
];

// ===================== 无尽模式 =====================
const ENDLESS = {
  endless: true,
  name: '无尽回廊', sub: 'ENDLESS', desc: '波次永无止境，敌人愈发凶猛但强化存在上限，每 10 波泰坦降临。看你能在八面来敌中坚持多久。',
  energy: 300, coreHP: 150,
  // 第 n 波敌人血量 = S 型曲线：前 20 波约每波 ×growth，随后平滑趋近上限 hpCap（不再无限指数增长）
  hpMul: 1.2, growth: 1.09, hpCap: 16,
  // 移速 / 攻击强化 = 波次项（快速起效并趋近 speedCap / atkCap）+ 时间项（每分钟累加 perMin，封顶 *TimeCap）
  speedCap: 0.45, atkCap: 0.6, rampTau: 25,
  speedTimeCap: 0.12, speedPerMin: 0.006,
  atkTimeCap: 0.3, atkPerMin: 0.015,
  repairHp: 10,                     // 每次修复核心恢复的完整度
  prep: 35, interPrep: 12,
  towers: TOWER_ORDER.slice(),
  portals: [
    { x: 0, y: 4, side: 'left' }, { x: 0, y: 14, side: 'left' },
    { x: 28, y: 4, side: 'right' }, { x: 28, y: 14, side: 'right' },
    { x: 6, y: 0, side: 'top' }, { x: 22, y: 0, side: 'top' },
    { x: 6, y: 18, side: 'bottom' }, { x: 22, y: 18, side: 'bottom' },
  ],
  obstacles: [
    ...rect(5, 4, 4, 1), ...rect(5, 4, 1, 4),
    ...rect(20, 4, 4, 1), ...rect(23, 4, 1, 4),
    ...rect(5, 14, 4, 1), ...rect(5, 11, 1, 4),
    ...rect(20, 14, 4, 1), ...rect(23, 11, 1, 4),
  ],
  waves: [], // 按需生成
};

// ===================== 压力测试关卡 =====================
// 性能基准：开局自动布置 120 座 5 级建筑，敌人持续补充到 150 个；核心 50 万血量，攻防照常结算，不写入存档
const STRESS_TEST = {
  stress: true,
  name: '压力测试', sub: 'STRESS TEST',
  desc: '性能基准：开局自动布置 120 座 5 级建筑，敌人持续补充至 150 个（含精英与泰坦，强化约等于无尽第 51 波）。核心拥有 50 万完整度，攻击、护盾、扣血照常结算；不写入存档。',
  energy: 999999, coreHP: 500000, buildingHP: 500000,
  hpMul: endlessHpMul(51),
  speedMul: 1 + endlessRamp(51, 30, ENDLESS.speedCap, ENDLESS.rampTau, ENDLESS.speedTimeCap, ENDLESS.speedPerMin),
  atkMul: 1 + endlessRamp(51, 30, ENDLESS.atkCap, ENDLESS.rampTau, ENDLESS.atkTimeCap, ENDLESS.atkPerMin),
  bountyMul: 1, prep: 0, interPrep: 0,
  towers: TOWER_ORDER.slice(),
  portals: [
    { x: 0, y: 4, side: 'left' }, { x: 0, y: 14, side: 'left' },
    { x: 28, y: 4, side: 'right' }, { x: 28, y: 14, side: 'right' },
    { x: 6, y: 0, side: 'top' }, { x: 22, y: 0, side: 'top' },
    { x: 6, y: 18, side: 'bottom' }, { x: 22, y: 18, side: 'bottom' },
  ],
  obstacles: [],
  waves: [],
  towerPlan: { pulse: 14, tesla: 10, laser: 12, missile: 10, cryo: 10, emp: 8, graviton: 8, shield: 8, repair: 8, rift: 8, execute: 6, wall: 18 },
  enemyTarget: 150,
  enemyWeights: { crawler: 22, runner: 14, tank: 12, flyer: 12, bomber: 8, healer: 7, hunter: 10, ravager: 8, boss: 3 },
  eliteChance: 0.15,
};

// 波次主题：出现波数 与 [敌人类型, 权重]
const ENDLESS_THEMES = [
  { name: '虫群汹涌', from: 1, types: [['crawler', 3], ['runner', 2]] },
  { name: '立体空袭', from: 4, types: [['flyer', 3], ['bomber', 2]] },
  { name: '重甲推进', from: 6, types: [['tank', 3], ['healer', 1], ['ravager', 2]] },
  { name: '猎杀小队', from: 12, types: [['hunter', 3], ['runner', 2], ['bomber', 1]] },
];
const ENDLESS_BOUNTY_FROM = 10; // 从第 10 波起赏金开始缓慢上调（上限 2 倍）
const ENDLESS_COST = { crawler: 1, runner: 1.1, flyer: 1.3, bomber: 1.6, healer: 3, hunter: 2.2, tank: 4, ravager: 4.5 };
const ENDLESS_UNLOCK = { crawler: 1, runner: 2, flyer: 4, tank: 6, bomber: 8, healer: 10, hunter: 12, ravager: 15 };
// 未解锁时的替补类型
const ENDLESS_FALLBACK = { crawler: 'crawler', runner: 'crawler', flyer: 'runner', bomber: 'flyer', healer: 'crawler', hunter: 'runner', tank: 'crawler', ravager: 'tank' };
const ENDLESS_GAP = { crawler: 0.5, runner: 0.35, flyer: 0.5, bomber: 0.7, healer: 1.6, hunter: 0.8, tank: 1.5, ravager: 1.6 };

// 第 n 波（从 1 开始）的敌人血量倍率：早期保持温和的指数热身，随后平滑封顶于 hpCap
function endlessHpMul(n) {
  const start = ENDLESS.hpMul, cap = ENDLESS.hpCap;
  const r = Math.log(ENDLESS.growth) / (1 - start / cap);
  return cap / (1 + ((cap - start) / start) * Math.exp(-r * Math.max(0, n - 1)));
}

// 封顶增幅（用于移速 / 攻击）：波次项按 tau 快速起效并趋近 waveCap，时间项每分钟累加 perMin 至 timeCap
function endlessRamp(n, minutes, waveCap, tau, timeCap, perMin) {
  return waveCap * (1 - Math.exp(-Math.max(0, n - 1) / tau)) + Math.min(timeCap, Math.max(0, minutes) * perMin);
}

// 生成第 n 波（从 1 开始）的构成。使用固定种子的随机数，保证"下一波预览"与实际一致
function endlessWave(n) {
  const rnd = mulberry32(47001 + n * 7919);
  const groups = [];
  const budget = 12 + n * 2.6 + n * n * 0.012;      // 本波的总"兵力点数"
  const gapScale = Math.max(0.5, 1 - n * 0.012);    // 波数越高出怪越密集

  if (n % 10 === 0) {
    // Boss 波：泰坦 + 护卫队
    const bosses = Math.max(1, Math.ceil(n / 15));
    groups.push(g('boss', bosses, 14, 'all', 3));
    const escorts = [['tank', 3], ['healer', 1], ['runner', 2], ['crawler', 2]].filter(([t]) => n >= ENDLESS_UNLOCK[t]);
    const total = escorts.reduce((sum, [, w]) => sum + w, 0);
    const share = (budget * 0.6) / total;
    escorts.forEach(([t, w], i) => {
      const count = Math.max(1, Math.round((share * w) / ENDLESS_COST[t]));
      groups.push(g(t, count, ENDLESS_GAP[t] * gapScale, 'all', 5 + i * 2));
    });
    return { name: '泰坦降临', groups };
  }

  const themes = ENDLESS_THEMES.filter(th => n >= th.from);
  const theme = themes[Math.floor(rnd() * themes.length)];
  // 按权重（带随机浮动）分配兵力点数；未解锁的类型由替补顶上
  const weights = {};
  for (const [type, w] of theme.types) {
    const t = n >= ENDLESS_UNLOCK[type] ? type : ENDLESS_FALLBACK[type];
    weights[t] = (weights[t] || 0) + w * (0.7 + rnd() * 0.6);
  }
  const list = Object.keys(weights);
  // 打乱出怪顺序，让每波的节奏略有不同
  list.sort(() => rnd() - 0.5);
  const total = list.reduce((sum, t) => sum + weights[t], 0);
  list.forEach((t, i) => {
    const count = Math.max(1, Math.round((budget * weights[t]) / total / ENDLESS_COST[t]));
    groups.push(g(t, count, ENDLESS_GAP[t] * gapScale, 'all', i === 0 ? 0 : Math.round(rnd() * 3)));
  });
  return { name: theme.name, groups };
}

