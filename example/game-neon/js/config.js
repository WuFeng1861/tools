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
  // ---- 地面区域建筑：不挡路、不占格，怪物与英雄可直接踩在上面 ----
  lava:     { name: '熔岩池',     cat: 'attack',  cost: 90,  hp: 180, range: 24,  dmg: 26, rate: 0, color: '#ff5a2a', field: true, slow: 0.12, burnDps: 16, burnDur: 2.5,
              desc: '涌出灼热熔岩覆盖地面，怪物可直接踩过：踩踏期间受到 {dmg|num} 点/秒伤害并附加灼烧（离开后继续燃烧 {burnDur|num} 秒，{burnDps|num} 点/秒）。对中毒目标伤害提高 30%。' },
  mire:     { name: '腐蚀沼泽',   cat: 'control', cost: 75,  hp: 180, range: 24,  dmg: 0,  rate: 0, color: '#3ddc97', field: true, slow: 0.42, corrodeDmg: 8, armorShred: 6,
              desc: '酸性泥潭覆盖地面，怪物可直接踩过：陷入沼泽减速 {slow|pct} 并受到 {corrodeDmg|num} 点/秒腐蚀伤害，护甲被削减 {armorShred|num} 点（离开后腐蚀残留 2 秒），方便炮塔集火高护甲敌人。' },
  spore:    { name: '剧毒孢子丛', cat: 'control', cost: 110, hp: 180, range: 24,  dmg: 0,  rate: 0, color: '#a4ff3e', field: true, slow: 0.18, poisonDps: 34, poisonDur: 3.5,
              desc: '疯长的异星毒草丛，怪物可直接踩过：缠绕减速 {slow|pct} 并感染剧毒，中毒期间每秒受到 {poisonDps|num} 点无视护甲的毒素伤害，离开草丛后仍持续 {poisonDur|num} 秒。' },
};
const TOWER_ORDER = ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'rift', 'execute', 'lava', 'mire', 'spore'];
// 建造栏默认热键池：前 10 个为数字键，之后依次为 Z C V B G T Y M K（避开游戏操作键）
const BUILD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'z', 'c', 'v', 'b', 'g', 't', 'y', 'm', 'k'];
// 已被游戏其它操作占用的按键，不能分配给建造快捷键
const RESERVED_BUILD_KEYS = ['w', 'a', 's', 'd', 'q', 'e', 'r', 'f', 'p', 'h', 'n', 'u', 'x'];
// 校验自定义建造快捷键：单个数字或字母且不与游戏操作冲突，合法返回小写键名，否则返回 null
function normalizeBuildKey(k) {
  if (typeof k !== 'string') return null;
  k = k.toLowerCase();
  if (!/^[0-9a-z]$/.test(k) || RESERVED_BUILD_KEYS.includes(k)) return null;
  return k;
}
// 计算各建筑实际生效的建造快捷键：优先使用自定义键（不重复时），其余按槽位顺序从 BUILD_KEYS 中递补空闲键
// list 为建筑 id 数组（通常只传已启用的建筑，保持未禁用建筑原有的默认键位）
function computeBuildKeys(list, overrides = TowerTuning.hotkeys, defaultsList = TOWER_ORDER) {
  const out = {}, used = {};
  for (const t of list) {
    const k = overrides[t];
    if (k && !used[k]) { out[t] = k; used[k] = true; }
  }
  for (const t of list) {
    if (out[t]) continue;
    // 默认键锚定该建筑在完整建造列表中的原始槽位，禁用其它建筑不会改变本建筑的默认键
    const slot = Math.max(0, defaultsList.indexOf(t));
    for (let n = 0; n < BUILD_KEYS.length; n++) {
      const k = BUILD_KEYS[(slot + n) % BUILD_KEYS.length];
      if (!used[k]) { out[t] = k; used[k] = true; break; }
    }
  }
  return out;
}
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
  burnDps:      { label: '灼烧每秒伤害', unit: '/秒' },
  burnDur:      { label: '灼烧持续时间', unit: '秒', step: 0.5 },
  corrodeDmg:   { label: '腐蚀每秒伤害', unit: '/秒' },
  armorShred:   { label: '护甲削减',     unit: '点' },
  poisonDps:    { label: '中毒每秒伤害', unit: '/秒' },
  poisonDur:    { label: '中毒持续时间', unit: '秒', step: 0.5 },
};
const TowerTuning = {
  KEY: 'neonBastionTowerTuning_v1',
  FORMAT: 'neon-bastion-tower-tuning',
  overrides: {}, // { 建筑id: { '字段名': 值 } }，只含与默认值不同的字段
  tierOverrides: {}, // { '组.等级': 值 } 全局升级倍率中与默认值不同的项
  disabled: {}, // { 建筑id: true } 禁用的建筑（不出现在建造栏、建造快捷键无效；不影响场上已建建筑）
  hotkeys: {}, // { 建筑id: 键名 } 自定义建造快捷键（与 BUILD_KEYS 默认槽位键不同才记录）
  _fields: null,
  isEnabled(type) { return !!TOWER_DEFAULTS[type] && !this.disabled[type]; },
  toggleEnabled(type) {
    if (!TOWER_DEFAULTS[type]) return false;
    if (this.disabled[type]) delete this.disabled[type]; else this.disabled[type] = true;
    this.save();
    return !this.disabled[type];
  },
  setAllEnabled(on) { this.disabled = {}; if (!on) for (const t in TOWER_DEFAULTS) this.disabled[t] = true; this.save(); },
  enabledCount() { let n = 0; for (const t in TOWER_DEFAULTS) if (!this.disabled[t]) n++; return n; },
  // 某建筑的有效建造快捷键：对当前所有启用建筑一起计算，避免互相冲突
  effectiveHotkeys(defaultsList = TOWER_ORDER) {
    const enabled = defaultsList.filter(t => TOWER_ORDER.includes(t) && !this.disabled[t]);
    return computeBuildKeys(enabled, this.hotkeys, defaultsList);
  },
  setHotkey(type, key) {
    if (!TOWER_DEFAULTS[type]) return false;
    if (key === null || key === '' || key === undefined) {
      delete this.hotkeys[type];
      this.save();
      return true;
    }
    const k = normalizeBuildKey(key);
    if (!k) return false;
    const defaultKey = BUILD_KEYS[TOWER_ORDER.indexOf(type)];
    if (k === defaultKey) delete this.hotkeys[type]; else this.hotkeys[type] = k;
    this.save();
    return true;
  },
  resetHotkeys() { this.hotkeys = {}; this.save(); },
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
  resetTower(type) {
    delete this.overrides[type];
    delete this.disabled[type];
    delete this.hotkeys[type];
    this.applyTower(type);
    this.save();
  },
  resetAll() {
    this.overrides = {};
    this.tierOverrides = {};
    this.disabled = {};
    this.hotkeys = {};
    this.apply();
    this.save();
  },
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
      disabled: Object.keys(this.disabled).filter(t => this.disabled[t]),
      hotkeys: { ...this.hotkeys },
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
    const nextDisabled = {};
    if (Array.isArray(data.disabled)) {
      for (const t of data.disabled) {
        if (TOWER_DEFAULTS[t]) nextDisabled[t] = true; else ignored++;
      }
    }
    const nextHotkeys = {};
    if (data.hotkeys && typeof data.hotkeys === 'object' && !Array.isArray(data.hotkeys)) {
      for (const type in data.hotkeys) {
        const k = normalizeBuildKey(data.hotkeys[type]);
        if (!TOWER_DEFAULTS[type] || !k) { ignored++; continue; }
        if (k !== BUILD_KEYS[TOWER_ORDER.indexOf(type)]) nextHotkeys[type] = k;
      }
    }
    this.overrides = next;
    this.tierOverrides = nextTier;
    this.disabled = nextDisabled;
    this.hotkeys = nextHotkeys;
    this.apply();
    this.save();
    const disabledCount = Object.keys(nextDisabled).length, hotkeyCount = Object.keys(nextHotkeys).length;
    return { applied: applied + tierCount, ignored, towers: touched, tierCount, disabledCount, hotkeyCount };
  },
  save() {
    try { localStorage.setItem(this.KEY, JSON.stringify({ towers: this.overrides, tier: this.tierOverrides, disabled: this.disabled, hotkeys: this.hotkeys })); } catch (e) { /* 无痕模式等 */ }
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
        if (d.disabled && typeof d.disabled === 'object' && !Array.isArray(d.disabled)) {
          this.disabled = {};
          for (const t in d.disabled) if (TOWER_DEFAULTS[t] && d.disabled[t]) this.disabled[t] = true;
        }
        if (d.hotkeys && typeof d.hotkeys === 'object' && !Array.isArray(d.hotkeys)) {
          this.hotkeys = {};
          for (const t in d.hotkeys) {
            const k = normalizeBuildKey(d.hotkeys[t]);
            if (TOWER_DEFAULTS[t] && k && k !== BUILD_KEYS[TOWER_ORDER.indexOf(t)]) this.hotkeys[t] = k;
          }
        }
        this.save();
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
// pathMode: 'flow' 沿流场绕开建筑前进；'direct' 无视建筑路线直冲核心（飞行单位恒为 direct）
// siege: 是否主动拆除附近 / 挡路的建筑；bldDmg = 每秒对建筑造成的伤害（再乘波次攻击倍率），bldRange = 触发拆除的距离
// 以上字段均可在「怪物属性设置」页面调整，并计入版本指纹
const ENEMIES = {
  crawler: { name: '爬行体', hp: 42,   speed: 55,  r: 11, bounty: 6,   coreDmg: 5,  armor: 0,  color: '#ff3b6b', pathMode: 'direct', siege: true,  bldDmg: 6,  bldRange: 46 },
  runner:  { name: '疾影',   hp: 26,   speed: 115, r: 9,  bounty: 6,   coreDmg: 5,  armor: 0,  color: '#ff8c42', pathMode: 'direct', siege: true,  bldDmg: 5,  bldRange: 44 },
  tank:    { name: '重甲兽', hp: 280,  speed: 32,  r: 16, bounty: 18,  coreDmg: 12, armor: 6,  color: '#c93a8c', contact: 14, pathMode: 'direct', siege: true, bldDmg: 14, bldRange: 52 },
  flyer:   { name: '浮游刺', hp: 52,   speed: 72,  r: 10, bounty: 8,   coreDmg: 5,  armor: 0,  color: '#b06bff', fly: true, pathMode: 'direct', siege: false, bldDmg: 0, bldRange: 0 },
  bomber:  { name: '自爆虫', hp: 38,   speed: 88,  r: 10, bounty: 8,   coreDmg: 10, armor: 0,  color: '#ffd23f', explode: 34, explodeR: 80, chaseR: 230, pathMode: 'direct', siege: false, bldDmg: 0, bldRange: 0 },
  healer:  { name: '修复者', hp: 95,   speed: 46,  r: 12, bounty: 14,  coreDmg: 5,  armor: 0,  color: '#ff6ef5', heal: 12, healR: 110, healEvery: 1, pathMode: 'direct', siege: true, bldDmg: 4, bldRange: 42 },
  hunter:  { name: '猎杀者', hp: 75,   speed: 98,  r: 11, bounty: 10,  coreDmg: 5,  armor: 0,  color: '#ff2a2a', chaseR: 260, contact: 14, pathMode: 'direct', siege: true, bldDmg: 8, bldRange: 46 },
  ravager: { name: '掠夺者', hp: 190,  speed: 48,  r: 14, bounty: 16,  coreDmg: 10, armor: 2,  color: '#ff4d4d', bldDmg: 22, bldRange: 52, contact: 10, pathMode: 'direct', siege: true },
  // 攻城爆破兽：进入建筑范围(fuseRange)后启动倒计时(fuseTime秒)；倒计时内累计受击伤害达到 defuseDmgForWave(n) 即可拆除引信，
  // 若未被攻击拆引信/击杀导致倒计时归零，则自爆对周围建筑(半径 blastR)造成 blastDmg 伤害。
  // 拆引信阈值随波次增长（第 9 波基础 110，每波 +30）并封顶（defuseCap = 950），避免高波血量膨胀导致无法拆引信或过低阈值被瞬秒无视机制。
  demolisher: { name: '攻城爆破兽', hp: 130, speed: 46, r: 13, bounty: 20, coreDmg: 12, armor: 2, color: '#ff6a1a', fuseRange: 125, fuseTime: 8, defuseBase: 110, defusePerWave: 30, defuseStartWave: 9, defuseCap: 950, blastR: 92, blastDmg: 85, contact: 8, pathMode: 'direct', siege: false, bldDmg: 0, bldRange: 0 },
  boss:    { name: '泰坦',   hp: 2600, speed: 24,  r: 26, bounty: 250, coreDmg: 30, armor: 12, color: '#ff2255', stunRes: 0.75, bldDmg: 60, bldRange: 70, summonEvery: 8, summon: 3, contact: 25, pathMode: 'direct', siege: true },
};

// 计算攻城爆破兽在第 n 波所需的累计受击拆引信伤害（随波次线性增长，封顶 defuseCap）
function defuseDmgForWave(n) {
  const d = ENEMIES.demolisher;
  const w = Math.max(d.defuseStartWave || 9, Number(n) || 1);
  return Math.min(d.defuseCap || 950, Math.round((d.defuseBase || 110) + (w - (d.defuseStartWave || 9)) * (d.defusePerWave || 30)));
}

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
  // 精英占比随波次持续上升：chance = chance + chanceK × √(波数-endlessFrom)，上限 chanceCap
  chance: 0.05, chanceK: 0.025, chanceCap: 0.55,
  // 每波保底精英数量 = minBase + floor(波数 / minEvery)，上限 chanceMax（后期按整体数量比例自然提升）
  minBase: 1, minEvery: 12, chanceMax: 24,
  // 双 / 三词条概率同样随波次上升并封顶
  doubleFrom: 20, doubleChance: 0.35, doubleStep: 0.004, doubleCap: 0.8,
  tripleFrom: 35, tripleChance: 0.12, tripleStep: 0.003, tripleCap: 0.6,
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
    towers: ['pulse', 'cryo', 'mire', 'repair', 'wall'],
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
    towers: ['pulse', 'tesla', 'missile', 'cryo', 'mire', 'lava', 'shield', 'repair', 'wall'],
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
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'mire', 'emp', 'shield', 'repair', 'wall', 'lava', 'bomb'],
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
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'mire', 'emp', 'graviton', 'shield', 'repair', 'wall', 'lava', 'spore', 'rift'],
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
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'mire', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'lava', 'spore', 'rift'],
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
      [g('tank', 6, 1.4), g('flyer', 12, 0.45, 'all', 4), g('demolisher', 3, 2.2, 'all', 3), g('crawler', 12, 0.5, 'all', 2)],
      [g('boss', 1, 0), g('demolisher', 4, 2.0, 'all', 4), g('healer', 3, 3), g('runner', 16, 0.3, 'all', 6)],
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
    towers: ['pulse', 'tesla', 'laser', 'missile', 'cryo', 'mire', 'emp', 'graviton', 'shield', 'repair', 'wall', 'bomb', 'mine', 'lava', 'spore', 'rift', 'execute'],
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
  name: '无尽回廊', sub: 'ENDLESS', desc: '波次永无止境，敌人持续强化并逐步逼近极限，最终将无法阻挡。每 10 波泰坦降临。看你能在八面来敌中坚持多久。',
  energy: 300, coreHP: 150,
  // 【血量】两段式曲线（在「怪物属性设置 → 无尽成长曲线」可调）：
  //   1~hpKneeWave 波：沿用原 S 型曲线（早期每波约 ×growth 热身，封顶 hpEarlyCap），保持前期手感不变；
  //   hpKneeWave 波之后：以对数连续的方式接入 Gompertz 缓坡，每波增速从约 2.7% 缓慢衰减，平滑趋近 hpCap（999×）。
  //   这样既不会前期暴涨，也不会出现某一波突然必死的硬墙。
  hpMul: 1.2, growth: 1.09,
  hpEarlyCap: 64, hpKneeWave: 40, hpCap: 999, hpLateTau: 140,
  // 【攻击】波次项 = (1 - e^(-(n-1)/atkTau))^atkPower × (atkCap-1)：前期极平缓，后期指数级爬升并渐近 atkCap（999×）；
  //   另叠加随时间累计的极小加成（atkTimeCap / atkPerMin，前期手感用，后期可忽略）。
  atkCap: 999, atkTau: 300, atkPower: 3,
  atkTimeCap: 0.3, atkPerMin: 0.015,
  // 【漏怪核心伤害】单独封顶（coreAtkCap 倍），否则 999× 攻击会让一次漏怪直接秒杀核心
  coreAtkCap: 4, coreAtkTau: 110,
  // 移速：波次项快速起效并趋近 speedCap + 时间项每分钟累加 perMin，封顶 speedTimeCap
  speedCap: 1.35, rampTau: 25, speedRampTau: 75,
  speedTimeCap: 0.12, speedPerMin: 0.006,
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
  speedMul: 1 + endlessRamp(51, 30, ENDLESS.speedCap, ENDLESS.speedRampTau, ENDLESS.speedTimeCap, ENDLESS.speedPerMin),
  atkMul: endlessAtkMul(51, 30),
  coreAtkMul: 1,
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
  enemyWeights: { crawler: 20, runner: 13, tank: 12, flyer: 11, bomber: 8, healer: 6, hunter: 10, ravager: 8, demolisher: 6, boss: 3 },
  eliteChance: 0.15,
};

// 波次主题：出现波数 与 [敌人类型, 权重]
const ENDLESS_THEMES = [
  { name: '虫群汹涌', from: 1, types: [['crawler', 3], ['runner', 2]] },
  { name: '立体空袭', from: 4, types: [['flyer', 3], ['bomber', 2]] },
  { name: '重甲推进', from: 6, types: [['tank', 3], ['healer', 1], ['ravager', 2]] },
  { name: '爆破突袭', from: 9, types: [['demolisher', 3], ['crawler', 2], ['bomber', 1]] },
  { name: '猎杀小队', from: 12, types: [['hunter', 3], ['runner', 2], ['bomber', 1], ['demolisher', 1]] },
];
const ENDLESS_BOUNTY_FROM = 10; // 从第 10 波起赏金开始缓慢上调（上限 2 倍）
const ENDLESS_COST = { crawler: 1, runner: 1.1, flyer: 1.3, bomber: 1.6, healer: 3, hunter: 2.2, tank: 4, ravager: 4.5, demolisher: 3.2 };
const ENDLESS_UNLOCK = { crawler: 1, runner: 2, flyer: 4, tank: 6, bomber: 8, demolisher: 9, healer: 10, hunter: 12, ravager: 15 };
// 未解锁时的替补类型
const ENDLESS_FALLBACK = { crawler: 'crawler', runner: 'crawler', flyer: 'runner', bomber: 'flyer', healer: 'crawler', hunter: 'runner', tank: 'crawler', ravager: 'tank', demolisher: 'bomber' };
const ENDLESS_GAP = { crawler: 0.5, runner: 0.35, flyer: 0.5, bomber: 0.7, healer: 1.6, hunter: 0.8, tank: 1.5, ravager: 1.6, demolisher: 1.4 };

// ===================== 怪物数值调校 =====================
// 玩家在「怪物属性设置」页面修改的怪物属性、行为（是否绕行 / 是否拆建筑）与无尽成长曲线保存在本地（只存与默认值不同的项）。
// 修改立即生效，并计入版本指纹（机器人 / 进化器据此切换到对应的新版本策略库）。
const MONSTER_DEFAULTS = JSON.parse(JSON.stringify(ENEMIES));
const ENDLESS_DEFAULTS = JSON.parse(JSON.stringify(ENDLESS));
const MONSTER_ORDER = ['crawler', 'runner', 'tank', 'bomber', 'healer', 'hunter', 'ravager', 'demolisher', 'flyer', 'boss'];
const MONSTER_FIELDS = {
  hp:            { label: '生命',           unit: '' },
  speed:         { label: '移速',           unit: 'px/s' },
  armor:         { label: '护甲',           unit: '点' },
  coreDmg:       { label: '漏怪核心伤害',   unit: '' },
  bounty:        { label: '赏金',           unit: '能量' },
  bldDmg:        { label: '拆建筑伤害 / 秒', unit: '' },
  bldRange:      { label: '拆建筑触发距离', unit: 'px' },
  contact:       { label: '接触英雄伤害',   unit: '' },
  explode:       { label: '自爆英雄伤害',   unit: '' },
  explodeR:      { label: '自爆半径',       unit: 'px' },
  chaseR:        { label: '追击英雄距离',   unit: 'px' },
  heal:          { label: '治疗量 / 次',     unit: '' },
  healR:         { label: '治疗半径',       unit: 'px' },
  fuseRange:     { label: '引信触发范围',   unit: 'px' },
  fuseTime:      { label: '引信倒计时',     unit: '秒', step: 0.5 },
  defuseBase:    { label: '拆引信基础伤害', unit: '' },
  defusePerWave: { label: '拆引信每波增量', unit: '' },
  defuseCap:     { label: '拆引信伤害上限', unit: '' },
  blastR:        { label: '自爆波及半径',   unit: 'px' },
  blastDmg:      { label: '自爆建筑伤害',   unit: '' },
  summonEvery:   { label: '召唤间隔',       unit: '秒', step: 0.5 },
  summon:        { label: '每次召唤数量',   unit: '个' },
  stunRes:       { label: '控制抗性',       unit: '%', pct: true },
};
const ENDLESS_FIELDS = {
  hpMul:         { label: '初始血量倍率',       unit: '×', step: 0.05 },
  growth:        { label: '前期每波血量增速',   unit: '×', step: 0.005 },
  hpEarlyCap:    { label: '前期血量封顶',       unit: '×' },
  hpKneeWave:    { label: '后期缓坡起始波',     unit: '波' },
  hpCap:         { label: '最终血量上限',       unit: '×' },
  hpLateTau:     { label: '后期缓坡时间常数',   unit: '波' },
  atkCap:        { label: '攻击最终上限',       unit: '×' },
  atkTau:        { label: '攻击攀升时间常数',   unit: '波' },
  atkPower:      { label: '攻击攀升陡度指数',   unit: '', step: 0.1 },
  atkTimeCap:    { label: '时间项攻击上限',     unit: '×', step: 0.05 },
  atkPerMin:     { label: '每分钟攻击增量',     unit: '×', step: 0.005 },
  coreAtkCap:    { label: '漏怪核心伤害上限',   unit: '×' },
  coreAtkTau:    { label: '核心伤害攀升常数',   unit: '波' },
  speedCap:      { label: '移速波次上限',       unit: '×', step: 0.05 },
  speedRampTau:  { label: '移速攀升常数',       unit: '波' },
  speedTimeCap:  { label: '移速时间项上限',     unit: '×', step: 0.01 },
  speedPerMin:   { label: '每分钟移速增量',     unit: '×', step: 0.001 },
};
const MonsterTuning = {
  KEY: 'neonBastionMonsterTuning_v1',
  FORMAT: 'neon-bastion-monster-tuning',
  overrides: {},  // { 怪物id: { 字段: 值 | pathMode: 'flow'|'direct' | siege: boolean } }
  growth: {},     // { ENDLESS 字段: 值 } 与默认不同的成长曲线项
  _fields: null,
  read(obj, key) { return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); },
  fields(type) {
    if (!this._fields) {
      this._fields = {};
      for (const t of MONSTER_ORDER) {
        const d = MONSTER_DEFAULTS[t], list = [];
        if (!d) { this._fields[t] = list; continue; }
        for (const key in MONSTER_FIELDS) {
          const v = d[key];
          if (typeof v === 'number' && (v !== 0 || ((key === 'bldDmg' || key === 'bldRange') && !d.fly))) list.push(key);
        }
        this._fields[t] = list;
      }
    }
    return this._fields[type] || [];
  },
  get(type, key) { return this.read(ENEMIES[type], key); },
  def(type, key) { return this.read(MONSTER_DEFAULTS[type], key); },
  isChanged(type, key) {
    const o = this.overrides[type];
    return !!(o && Object.prototype.hasOwnProperty.call(o, key));
  },
  normalize(v) {
    v = Number(v);
    if (!Number.isFinite(v) || v < 0) return null;
    return Math.round(v * 10000) / 10000;
  },
  _clean(type) { const o = this.overrides[type]; if (o && !Object.keys(o).length) delete this.overrides[type]; },
  // 设置怪物数值字段
  set(type, key, value) {
    if (!MONSTER_DEFAULTS[type] || !this.fields(type).includes(key)) return false;
    const v = this.normalize(value);
    if (v === null) return false;
    const o = this.overrides[type] || (this.overrides[type] = {});
    if (v === this.def(type, key)) delete o[key]; else o[key] = v;
    this._clean(type);
    ENEMIES[type][key] = v;
    this.save();
    return true;
  },
  resetField(type, key) {
    const o = this.overrides[type];
    if (o) { delete o[key]; this._clean(type); }
    ENEMIES[type][key] = this.def(type, key);
    this.save();
  },
  // ---------- 行为：寻路方式 / 是否拆建筑 ----------
  pathMode(type) {
    const d = MONSTER_DEFAULTS[type];
    if (!d) return 'flow';
    if (d.fly) return 'direct';
    return this.get(type, 'pathMode') || (d.pathMode || 'flow');
  },
  isSiege(type) { return !!this.get(type, 'siege'); },
  _setBehavior(type, key, value) {
    const d = MONSTER_DEFAULTS[type];
    const o = this.overrides[type] || (this.overrides[type] = {});
    if (value === d[key]) delete o[key]; else o[key] = value;
    this._clean(type);
    ENEMIES[type][key] = value;
    this.save();
  },
  // 直冲型地面怪必须能拆掉挡住它的建筑；开启拆建筑时若还没有拆建筑数值则补默认值
  _ensureSiegeNumbers(type) {
    const d = MONSTER_DEFAULTS[type];
    if (!d || d.fly) return;
    if (!(Number(this.get(type, 'bldDmg')) > 0)) this.set(type, 'bldDmg', 12);
    if (!(Number(this.get(type, 'bldRange')) > 0)) this.set(type, 'bldRange', 48);
  },
  setPathMode(type, mode) {
    const d = MONSTER_DEFAULTS[type];
    if (!d || d.fly || (mode !== 'flow' && mode !== 'direct')) return false;
    this._setBehavior(type, 'pathMode', mode);
    if (mode === 'direct') {
      if (d.siege) this._setBehavior(type, 'siege', true);
      this._ensureSiegeNumbers(type);
    }
    return true;
  },
  toggleSiege(type) {
    const d = MONSTER_DEFAULTS[type];
    if (!d || d.fly) return false;
    const next = !this.isSiege(type);
    this._setBehavior(type, 'siege', next);
    if (next) this._ensureSiegeNumbers(type);
    return next;
  },
  resetType(type) {
    if (!MONSTER_DEFAULTS[type]) return;
    delete this.overrides[type];
    this.applyTowerless(type);
    this.save();
  },
  applyTowerless(type) {
    const d = MONSTER_DEFAULTS[type], cur = ENEMIES[type];
    for (const k in d) cur[k] = Array.isArray(d[k]) ? d[k].slice() : d[k];
    const o = this.overrides[type];
    if (o) for (const k in o) cur[k] = o[k];
  },
  // ---------- 无尽成长曲线 ----------
  growthDef(key) { return ENDLESS_DEFAULTS[key]; },
  growthGet(key) { return ENDLESS[key]; },
  growthChanged(key) { return Object.prototype.hasOwnProperty.call(this.growth, key); },
  _growthValid(key, raw) {
    if (!ENDLESS_FIELDS[key] || raw === null || raw === '' || typeof raw === 'boolean') return null;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) return null;
    return Math.round(v * 10000) / 10000;
  },
  setGrowth(key, value) {
    const v = this._growthValid(key, value);
    if (v === null) return false;
    if (v === ENDLESS_DEFAULTS[key]) delete this.growth[key]; else this.growth[key] = v;
    ENDLESS[key] = v;
    this.refreshDerived();
    this.save();
    return true;
  },
  resetGrowthField(key) {
    delete this.growth[key];
    if (ENDLESS_DEFAULTS[key] !== undefined) ENDLESS[key] = ENDLESS_DEFAULTS[key];
    this.refreshDerived();
    this.save();
  },
  resetGrowth() { this.growth = {}; this.apply(); this.save(); },
  // 压力测试关卡的静态倍率随曲线刷新
  refreshDerived() {
    try {
      if (typeof STRESS_TEST !== 'undefined' && STRESS_TEST) {
        STRESS_TEST.hpMul = endlessHpMul(51);
        STRESS_TEST.atkMul = endlessAtkMul(51, 30);
      }
    } catch (e) { /* ignore */ }
  },
  apply() {
    for (const t of Object.keys(MONSTER_DEFAULTS)) this.applyTowerless(t);
    for (const key in ENDLESS_DEFAULTS) if (typeof ENDLESS_DEFAULTS[key] === 'number') ENDLESS[key] = ENDLESS_DEFAULTS[key];
    for (const key in this.growth) {
      const v = this._growthValid(key, this.growth[key]);
      if (v !== null) ENDLESS[key] = v;
    }
    this.refreshDerived();
  },
  changedCount() {
    let n = Object.keys(this.growth).length;
    for (const t in this.overrides) n += Object.keys(this.overrides[t]).length;
    return n;
  },
  save() {
    try { localStorage.setItem(this.KEY, JSON.stringify({ monsters: this.overrides, growth: this.growth })); } catch (e) { /* 无痕模式等 */ }
  },
  // 导入校验后的覆盖数据（不改动 ENEMIES/ENDLESS，须再调用 apply()）
  _importInto(nextMonsters, nextGrowth, data, countOnly) {
    let applied = 0, ignored = 0;
    // 支持 { monsters: {...} }、{ changes: {...} } 以及 MonsterTuning.exportMeta() 的 { overrides: {...} }
    const src = data && (data.monsters || data.changes || data.overrides);
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      for (const type in src) {
        if (!MONSTER_DEFAULTS[type] || !src[type] || typeof src[type] !== 'object') { ignored++; continue; }
        const isFly = MONSTER_DEFAULTS[type].fly;
        for (const key in src[type]) {
          const raw = src[type][key];
          if (key === 'pathMode') {
            if (src[type][key] !== 'flow' && src[type][key] !== 'direct') { ignored++; continue; }
            if (isFly) continue;
            if (src[type][key] === MONSTER_DEFAULTS[type].pathMode) { if (nextMonsters[type]) delete nextMonsters[type].pathMode; }
            else (nextMonsters[type] || (nextMonsters[type] = {})).pathMode = src[type][key];
            applied++; continue;
          }
          if (key === 'siege') {
            if (typeof raw !== 'boolean' || isFly) { ignored++; continue; }
            if (raw === !!MONSTER_DEFAULTS[type].siege) { if (nextMonsters[type]) delete nextMonsters[type].siege; }
            else (nextMonsters[type] || (nextMonsters[type] = {})).siege = raw;
            applied++; continue;
          }
          const v = this.normalize(raw);
          if (v === null || !this.fields(type).includes(key)) { ignored++; continue; }
          if (v === this.def(type, key)) { if (nextMonsters[type]) delete nextMonsters[type][key]; }
          else (nextMonsters[type] || (nextMonsters[type] = {}))[key] = v;
          applied++;
        }
        if (nextMonsters[type] && !Object.keys(nextMonsters[type]).length) delete nextMonsters[type];
      }
    }
    const gsrc = data && data.growth;
    if (gsrc && typeof gsrc === 'object' && !Array.isArray(gsrc)) {
      for (const key in gsrc) {
        const v = this._growthValid(key, gsrc[key]);
        if (v === null) { ignored++; continue; }
        if (v === ENDLESS_DEFAULTS[key]) delete nextGrowth[key]; else nextGrowth[key] = v;
        applied++;
      }
    }
    return { applied, ignored };
  },
  exportMeta() {
    return { overrides: JSON.parse(JSON.stringify(this.overrides)), growth: { ...this.growth } };
  },
  exportData() {
    return {
      format: this.FORMAT, version: 1, exportedAt: new Date().toISOString(),
      monsters: JSON.parse(JSON.stringify(this.overrides)), growth: { ...this.growth },
      defaults: { monsters: JSON.parse(JSON.stringify(MONSTER_DEFAULTS)), growth: { ...ENDLESS_DEFAULTS } },
    };
  },
  // 从快照/导入数据整体替换（游戏内导入用；返回 { applied, ignored } 或 null）
  importData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (!data.monsters && !data.changes && !data.overrides && !data.growth) return null;
    const nextM = {}, nextG = {};
    const r = this._importInto(nextM, nextG, data);
    this.overrides = nextM; this.growth = nextG;
    this.apply();
    this.save();
    return r;
  },
  // 仿真器注入：直接套用机器人/进化器读到的覆盖快照（不读写 localStorage）
  applySnapshot(meta) {
    const nextM = {}, nextG = {};
    if (meta && typeof meta === 'object') this._importInto(nextM, nextG, meta);
    this.overrides = nextM; this.growth = nextG;
    this.apply();
  },
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(this.KEY));
      if (d && typeof d === 'object' && !Array.isArray(d)) {
        const nextM = {}, nextG = {};
        this._importInto(nextM, nextG, d);
        this.overrides = nextM; this.growth = nextG;
      }
    } catch (e) { /* 忽略损坏的数据 */ }
    this.apply();
  },
  resetAll() { this.overrides = {}; this.growth = {}; this.apply(); this.save(); },
};

// 第 n 波（从 1 开始）的敌人血量倍率：两段式曲线
//   第 1 段（n ≤ hpKneeWave）：原 S 型曲线，早期每波 ×growth，封顶 hpEarlyCap；
//   第 2 段（n >  hpKneeWave）：Gompertz 缓坡，从衔接点起以缓慢衰减的百分比增速爬升，平滑趋近 hpCap（最大 999 倍）
function endlessHpMul(n) {
  const E = ENDLESS;
  const nn = Math.max(1, Number(n) || 1);
  const start = Math.max(0.0001, E.hpMul || 1.2);
  const earlyCap = Math.max(start, E.hpEarlyCap || E.hpCap || 64);
  const r = Math.log(Math.max(1.0001, E.growth || 1.09)) / (1 - start / earlyCap);
  const earlyAt = (k) => earlyCap / (1 + ((earlyCap - start) / start) * Math.exp(-r * k));
  const knee = Math.max(1, Math.floor(E.hpKneeWave || 40));
  if (nn <= knee) return earlyAt(nn - 1);
  const hpKnee = earlyAt(knee - 1);
  const cap = Math.max(hpKnee, E.hpCap || 999);
  const tau = Math.max(1, E.hpLateTau || 140);
  return cap * Math.pow(hpKnee / cap, Math.exp(-(nn - knee) / tau));
}

// 攻击强化（波次项 + 时间项）：幂次缓起，后期平滑逼近 atkCap（最大 999 倍）
function endlessAtkMul(n, minutes) {
  const E = ENDLESS;
  const waveCap = Math.max(0, (E.atkCap != null ? E.atkCap : 1) - 1);
  const tau = Math.max(1, E.atkTau || 300);
  const power = Math.max(0.2, E.atkPower || 3);
  const prog = 1 - Math.exp(-Math.max(0, (Number(n) || 1) - 1) / tau);
  const wavePart = Math.pow(prog, power) * waveCap;
  const timePart = Math.min(E.atkTimeCap || 0, Math.max(0, Number(minutes) || 0) * (E.atkPerMin || 0));
  return 1 + wavePart + timePart;
}

// 漏怪对核心的伤害倍率（独立于攻击倍率，单独封顶，避免后期一次漏怪直接秒杀核心）
function endlessCoreAtkMul(n) {
  const E = ENDLESS;
  const cap = Math.max(1, E.coreAtkCap || 4);
  const tau = Math.max(1, E.coreAtkTau || 110);
  return 1 + (cap - 1) * (1 - Math.exp(-Math.max(0, (Number(n) || 1) - 1) / tau));
}

// 封顶增幅（用于移速）：波次项按 tau 快速起效并趋近 waveCap，时间项每分钟累加 perMin 至 timeCap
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
    const escorts = [['tank', 3], ['healer', 1], ['runner', 2], ['crawler', 2], ['demolisher', n >= 20 ? 2 : 0]].filter(([t, w]) => w > 0 && n >= ENDLESS_UNLOCK[t]);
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

// 读取本地保存的怪物属性 / 行为 / 成长曲线修改（仅浏览器 localStorage；仿真器在加载源码后通过 applySnapshot 注入）
MonsterTuning.load();
