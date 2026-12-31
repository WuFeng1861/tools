'use strict';

// ===================== 进度与偏好 / 当局持久化存档 =====================
const Progress = {
  KEY: 'neonBastionProgress_v1',
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(this.KEY));
      if (d && typeof d.unlocked === 'number') {
        return { unlocked: clamp(d.unlocked, 1, LEVELS.length), stars: (d.stars || []).slice(0, LEVELS.length), bestEndless: Math.max(0, d.bestEndless || 0) };
      }
    } catch (e) { /* 忽略损坏的存档 */ }
    return { unlocked: 1, stars: [], bestEndless: 0 };
  },
  save(p) {
    try { localStorage.setItem(this.KEY, JSON.stringify(p)); } catch (e) { /* 无痕模式等 */ }
  },
  record(p, idx, stars) {
    p.stars[idx] = Math.max(p.stars[idx] || 0, stars);
    p.unlocked = Math.max(p.unlocked, Math.min(LEVELS.length, idx + 2));
    this.save(p);
  },
  recordEndless(p, wave) {
    p.bestEndless = Math.max(p.bestEndless || 0, wave);
    this.save(p);
  },
  reset() {
    try { localStorage.removeItem(this.KEY); } catch (e) { /* ignore */ }
  },
};

const Settings = {
  KEY: 'neonBastionSettings_v1',
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(this.KEY));
      if (d && typeof d === 'object') {
        return {
          autoSaveSec: typeof d.autoSaveSec === 'number' && [0, 5, 10, 30, 60].includes(d.autoSaveSec) ? d.autoSaveSec : 10,
          autoFire: typeof d.autoFire === 'boolean' ? d.autoFire : true,
          shakeMaxRate: typeof d.shakeMaxRate === 'number' && Number.isFinite(d.shakeMaxRate) ? clamp(Math.round(d.shakeMaxRate * 2) / 2, 0, 5) : 1.0,
        };
      }
    } catch (e) { /* ignore */ }
    return { autoSaveSec: 10, autoFire: true, shakeMaxRate: 1.0 };
  },
  save(s) {
    try { localStorage.setItem(this.KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
  },
};

const RunSave = {
  KEY: 'neonBastionRunSave_v1',
  VERSION: 1,
  load() {
    try {
      const d = JSON.parse(localStorage.getItem(this.KEY));
      if (!d || d.version !== this.VERSION) return null;
      if (d.levelIdx !== 'endless' && (typeof d.levelIdx !== 'number' || d.levelIdx < 0 || d.levelIdx >= LEVELS.length)) return null;
      if (!Array.isArray(d.grid) || d.grid.length !== COLS * ROWS) return null;
      return d;
    } catch (e) { return null; }
  },
  write(data) {
    try {
      localStorage.setItem(this.KEY, JSON.stringify(data));
      return true;
    } catch (e) { return false; }
  },
  clear() {
    try { localStorage.removeItem(this.KEY); } catch (e) { /* ignore */ }
  },
};

// ===================== 复用空间哈希网格（优化大量敌人索敌 / 分离 / 弹道碰撞） =====================
class SpatialGrid {
  constructor(cellSize) {
    this.cell = cellSize;
    this.cols = Math.ceil(VIEW_W / cellSize);
    this.rows = Math.ceil(VIEW_H / cellSize);
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);
    this.used = [];
    this._queryBuf = [];
    this._candBuf = [];
  }
  clear() {
    for (let i = 0; i < this.used.length; i++) this.buckets[this.used[i]].length = 0;
    this.used.length = 0;
  }

  insert(e) {
    const cx = clamp((e.x / this.cell) | 0, 0, this.cols - 1);
    const cy = clamp((e.y / this.cell) | 0, 0, this.rows - 1);
    const idx = cy * this.cols + cx;
    const b = this.buckets[idx];
    if (b.length === 0) this.used.push(idx);
    b.push(e);
  }

  // 查询与圆 (x, y, r) 相交的网格单元中的所有敌人（复用内部缓冲，零 GC）
  queryRadius(x, y, r) {
    const out = this._queryBuf;
    out.length = 0;
    const c0 = clamp(((x - r) / this.cell) | 0, 0, this.cols - 1);
    const c1 = clamp(((x + r) / this.cell) | 0, 0, this.cols - 1);
    const r0 = clamp(((y - r) / this.cell) | 0, 0, this.rows - 1);
    const r1 = clamp(((y + r) / this.cell) | 0, 0, this.rows - 1);
    for (let cy = r0; cy <= r1; cy++) {
      const row = cy * this.cols;
      for (let cx = c0; cx <= c1; cx++) {
        const b = this.buckets[row + cx];
        for (let i = 0; i < b.length; i++) out.push(b[i]);
      }
    }
    return out;
  }

  // 查询线段 (x1,y1)-(x2,y2) 外扩 pad 后的网格单元中的敌人
  queryRect(x1, y1, x2, y2, pad) {
    const out = this._queryBuf;
    out.length = 0;
    const minX = Math.min(x1, x2) - pad, maxX = Math.max(x1, x2) + pad;
    const minY = Math.min(y1, y2) - pad, maxY = Math.max(y1, y2) + pad;
    const c0 = clamp((minX / this.cell) | 0, 0, this.cols - 1);
    const c1 = clamp((maxX / this.cell) | 0, 0, this.cols - 1);
    const r0 = clamp((minY / this.cell) | 0, 0, this.rows - 1);
    const r1 = clamp((maxY / this.cell) | 0, 0, this.rows - 1);
    for (let cy = r0; cy <= r1; cy++) {
      const row = cy * this.cols;
      for (let cx = c0; cx <= c1; cx++) {
        const b = this.buckets[row + cx];
        for (let i = 0; i < b.length; i++) out.push(b[i]);
      }
    }
    return out;
  }
}
SpatialGrid._nbX = [1, -1, 0, 1];
SpatialGrid._nbY = [0, 1, 1, 1];

// ===================== 帧率监测（游戏 FPS + 屏幕刷新率 Hz） =====================
const STD_REFRESH_RATES = [60, 75, 90, 120, 144, 165, 180, 240, 360];

class PerfMonitor {
  constructor() {
    this.screenHz = 0;
    this.gameFps = 0;
    this._dts = [];
    this._fpsFrames = 0;
    this._fpsStart = 0;
    this._lastTick = 0;
  }

  tick(now) {
    if (!this._fpsStart) {
      this._fpsStart = now;
      this._lastTick = now;
      return;
    }
    const dt = now - this._lastTick;
    this._lastTick = now;
    this._fpsFrames++;

    if (!document.hidden && dt >= 3 && dt <= 26) {
      this._dts.push(dt);
      if (this._dts.length > 120) this._dts.shift();
      if (this._dts.length >= 10 && this._dts.length % 10 === 0) {
        const sorted = this._dts.slice().sort((a, b) => a - b);
        const k = Math.min(10, Math.max(4, Math.floor(sorted.length * 0.15)));
        let sum = 0;
        for (let i = 0; i < k; i++) sum += sorted[i];
        const avg = sum / k;
        if (avg > 0) {
          const raw = 1000 / avg;
          let snapped = Math.round(raw);
          for (const r of STD_REFRESH_RATES) {
            if (Math.abs(raw - r) / r <= 0.03) { snapped = r; break; }
          }
          this.screenHz = snapped;
        }
      }
    }

    const elapsed = now - this._fpsStart;
    if (elapsed >= 500) {
      this.gameFps = Math.round((this._fpsFrames * 1000) / elapsed);
      this._fpsFrames = 0;
      this._fpsStart = now;
    }
  }
}

// ===================== 游戏主体 =====================
class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new Renderer(canvas);
    this.state = 'menu';
    this.levelIdx = 0;
    this.speed = 1;
    this.time = 0;
    this.mouse = { x: VIEW_W / 2, y: VIEW_H / 2, down: false, inside: false };
    this.keys = {};
    this.pressed = new Set();
    this.enemies = []; this.towers = []; this.projectiles = []; this.particles = [];
    this.rings = []; this.beams = []; this.arcs = []; this.floats = []; this.healLinks = [];
    this.enemyGrid = new SpatialGrid(80);
    this.flow = new FlowField(); this.chaseFlow = new FlowField(); this._tmpFlow = new FlowField();
    // 直冲型怪物用：忽略建筑、只避静态地形的“最近路径”流场（建筑由怪物自己拆掉）
    this.directFlow = new FlowField(); this._directFlowDirty = true;
    this.grid = new Uint8Array(COLS * ROWS);
    this.noBuild = new Uint8Array(COLS * ROWS);
    this.buildType = null; this.selected = null;
    this.shakeMag = 0; this.announce = null; this.uiTimer = 0;
    this.progress = Progress.load();
    const savedSettings = Settings.load();
    this.autoSaveSec = savedSettings.autoSaveSec;
    this.autoFire = savedSettings.autoFire;
    this.shakeMaxRate = savedSettings.shakeMaxRate;
    this._shakeTokens = 1;
    this._lastShakeAt = 0;
    this._saveAcc = 0;
    this._lastSaveAt = 0;
    this.hasLiveBoss = false;
    this.bossTarget = null;
    this.bossFadeT = 0;
    this.perf = new PerfMonitor();
    this._ghost = null; this.flowVersion = 0;
    // 自适应渲染分辨率：renderScale 为画布后备存储相对 dpr 的倍率，GPU 吃紧时由 adaptQuality 调低
    this.renderScale = 1;
    this._rsAcc = 0; this._rsN = 0; this._rsBad = 0; this._rsGood = 0;
    this._needsRender = 2;

    this.loadLevel(0);
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    // 舞台尺寸会随顶部栏 / 建造栏的显隐而变化，需要时重新缩放画布
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(document.getElementById('stage'));
    }
    UI.init(this);
    this.resize();
    UI.showMenu(this);

    this.last = performance.now();
    requestAnimationFrame(t => this.loop(t));
  }

  // ==================== 关卡 ====================
  loadLevel(idx) {
    this.levelIdx = idx;
    const L = this.level = idx === 'endless' ? ENDLESS : idx === 'stress' ? STRESS_TEST : LEVELS[idx];
    this.isEndless = !!L.endless;
    this.isStress = !!L.stress;
    this.maxTowerLevel = this.isEndless || this.isStress ? 5 : MAX_LVL;
    this._endlessWaves = [];
    this.grid.fill(0); this.noBuild.fill(0);
    this.core = { x: 13, y: 8, w: 3, h: 3 };
    this.coreCX = tileC(this.core.x + 1); this.coreCY = tileC(this.core.y + 1);
    this.coreTiles = [];
    for (let y = this.core.y; y < this.core.y + this.core.h; y++) {
      for (let x = this.core.x; x < this.core.x + this.core.w; x++) {
        const i = y * COLS + x;
        this.grid[i] = 1; this.noBuild[i] = 1;
        this.coreTiles.push({ x, y });
      }
    }
    for (const [x, y] of L.obstacles) { this.grid[y * COLS + x] = 1; this.noBuild[y * COLS + x] = 1; }
    // 传送门入口向内 3 格禁止建造
    const dir = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };
    L.portals.forEach((p, i) => {
      p.idx = i; p.flash = 0;
      const [dx, dy] = dir[p.side];
      for (let k = 0; k < 3; k++) {
        const tx = p.x + dx * k, ty = p.y + dy * k;
        if (tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) this.noBuild[ty * COLS + tx] = 1;
      }
    });
    this.coreMax = L.coreHP; this.coreHp = this.coreMax; this.coreFlash = 0;
    this.energy = L.energy;
    this.enemies = []; this.towers = []; this.projectiles = []; this.particles = [];
    this.rings = []; this.beams = []; this.arcs = []; this.floats = []; this.healLinks = [];
    this.waveIdx = 0; this.waveState = 'prep'; this.prepTimer = L.prep;
    this._manualHintShown = false;
    if (this.isStress) this.waveState = 'combat';
    this.spawnQueue = []; this.waveHpMul = L.hpMul; this.waveBountyMul = L.bountyMul || 1;
    this.waveSpeedMul = L.speedMul || 1; this.waveAtkMul = L.atkMul || 1; // 无尽模式中随波次 / 时间提升并封顶
    this.waveCoreAtkMul = L.coreAtkMul || 1; // 漏怪核心伤害倍率（独立封顶，避免高攻击倍率一次漏怪秒杀核心）
    this._eliteSeen = false; this._trapSweep = false;
    this.buildType = null; this.selected = null;
    this.shakeMag = 0; this.announce = null;
    this.hasLiveBoss = false; this.bossTarget = null; this.bossFadeT = 0;
    this.time = 0; this.chaseTimer = 0; this.chaseFlow.valid = false;
    this.stats = { kills: 0, leaks: 0, deaths: 0, built: 0, earned: 0 };
    this.hero = new Hero(this);
    this.computeFlow();
    this.computeDirectFlow();
    if (this.isStress) this.setupStress();
    this.renderer.rebuildStatic(this);
  }

  // 压力测试：按计划自动铺建筑（由内向外逐格尝试，始终保持传送门到核心的通路），再在场地上直接铺满敌人
  setupStress() {
    const L = this.level, plan = L.towerPlan;
    const rnd = mulberry32(20261220);
    const types = [];
    for (const type in plan) for (let i = 0; i < plan[type]; i++) types.push(type);
    for (let i = types.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = types[i]; types[i] = types[j]; types[j] = t; }

    const cx = this.core.x + 1, cy = this.core.y + 1;
    const order = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) order.push([x, y, Math.hypot(x - cx, y - cy)]);
    order.sort((a, b) => a[2] - b[2]);
    let placed = 0;
    for (const [x, y] of order) {
      if (!types.length) break;
      const i = y * COLS + x;
      if (this.grid[i] !== 0 || this.noBuild[i] || !this.pathOKAfter(x, y)) continue;
      const t = new Tower(types.pop(), x, y, 5);
      t.lvl = 5; t.recalc();
      this.applyStressHP(t);
      this.grid[i] = 1;
      this.towers.push(t);
      placed++;
    }
    this.computeFlow();
    this.stressTowerCount = placed;

    this._stressTotal = 0;
    for (const k in L.enemyWeights) this._stressTotal += L.enemyWeights[k];
    let tries = 0;
    while (this.enemies.length < L.enemyTarget && tries < L.enemyTarget * 60) {
      tries++;
      const gx = Math.floor(rnd() * COLS), gy = Math.floor(rnd() * ROWS);
      if (this.grid[gy * COLS + gx] !== 0 || this.flow.at(gx, gy) < 0) continue;
      const x = tileC(gx) + (rnd() - 0.5) * 20, y = tileC(gy) + (rnd() - 0.5) * 20;
      if (dist(x, y, this.coreCX, this.coreCY) < 180) continue;
      this.enemies.push(this.stressEnemy(rnd, x, y));
    }
  }

  applyStressHP(t) {
    t.maxHp = this.level.buildingHP;
    t.hp = t.maxHp;
  }

  stressType(rnd) {
    let r = rnd() * this._stressTotal;
    const w = this.level.enemyWeights;
    for (const type in w) { r -= w[type]; if (r <= 0) return type; }
    return 'crawler';
  }

  stressAffixes(rnd, type) {
    if (type === 'boss' || rnd() >= this.level.eliteChance) return null;
    const keys = ['slow', 'stun', 'pull'];
    for (let i = keys.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = keys[i]; keys[i] = keys[j]; keys[j] = t; }
    return keys.slice(0, rnd() < 0.3 ? 2 : 1);
  }

  stressEnemy(rnd, x, y) {
    const type = this.stressType(rnd);
    return new Enemy(type, x, y, this, { x: this.coreCX, y: this.coreCY }, this.stressAffixes(rnd, type));
  }

  // 敌人被击杀或抵达核心后，从传送门持续补充到目标数量（每帧最多 3 个，避免瞬间堆积）
  updateStress() {
    const deficit = this.level.enemyTarget - this.enemies.length;
    const rnd = Math.random;
    for (let i = 0; i < deficit && i < 3; i++) {
      const type = this.stressType(rnd);
      this.spawnEnemy({ type, portal: Math.floor(rnd() * this.level.portals.length), elite: this.stressAffixes(rnd, type) });
    }
  }

  startLevel(idx) {
    if (idx !== 'stress') RunSave.clear();
    this.loadLevel(idx);
    this.state = 'playing';
    this.speed = 1;
    this._saveAcc = 0;
    this._rsAcc = 0; this._rsN = 0; this._rsBad = 0; this._rsGood = 0;
    UI.hideOverlay();
    UI.setupLevel(this);
    this.resize(); // 顶部栏与建造栏出现后舞台变矮，立即重算画布尺寸
    this.announce = {
      text: `${this.level.sub} · ${this.level.name}`,
      sub: this.isStress ? `核心 ${this.level.coreHP} 完整度 · 敌人持续补充至 ${this.level.enemyTarget} 个（含精英与泰坦）`
        : this.isEndless ? '敌人强化存在上限 · 精英免疫控制 · 每隔 10 波泰坦降临' : `保护核心 · 抵御 ${this.level.waves.length} 波进攻`,
      t: 0, dur: 3.5, color: COLORS.cyan,
    };
    if (!this.isStress) this.saveRun(true);
    this.last = performance.now();
    SFX.play('click');
  }

  // ==================== 当局数据持久化与恢复 ====================
  serializeRun() {
    const h = this.hero;
    return {
      version: RunSave.VERSION,
      savedAt: Date.now(),
      levelIdx: this.levelIdx,
      isEndless: this.isEndless,
      time: this.time,
      speed: this.speed,
      energy: this.energy,
      coreHp: this.coreHp,
      coreMax: this.coreMax,
      waveIdx: this.waveIdx,
      waveState: this.waveState,
      prepTimer: this.prepTimer,
      waveHpMul: this.waveHpMul,
      waveBountyMul: this.waveBountyMul,
      waveSpeedMul: this.waveSpeedMul,
      waveAtkMul: this.waveAtkMul,
      waveCoreAtkMul: this.waveCoreAtkMul,
      spawnQueue: this.spawnQueue.map(item => ({ t: item.t, type: item.type, portal: item.portal, elite: item.elite || null })),
      grid: Array.from(this.grid),
      towers: this.towers.filter(t => !t.dead).map(t => {
        const o = {
          type: t.type, gx: t.gx, gy: t.gy, lvl: t.lvl, hp: t.hp,
          cooldown: t.cooldown, angle: t.angle, ramp: t.ramp,
          pool: t.pool, regenDelay: t.regenDelay, invested: t.invested, maxLvl: t.maxLvl,
        };
        if (t.def.trap) { o.fuse = t.fuse; o.arm = t.arm; o.armed = t.armed; }
        return o;
      }),
      enemies: this.enemies.filter(e => !e.dead).map(e => ({
        type: e.type, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, armor: e.armor,
        dirA: e.dirA, slow: e.slow, stun: e.stun, contactCd: e.contactCd,
        burn: e.burn, burnDps: e.burnDps, poison: e.poison, poisonDps: e.poisonDps, corrode: e.corrode, armorShred: e.armorShred,
        attackCd: e.attackCd, summonCd: e.summonCd, healCd: e.healCd, age: e.age,
        fuseActive: e.fuseActive, fuseTimer: e.fuseTimer, fuseDefused: !!e.fuseDefused, fuseDmgTaken: e.fuseDmgTaken || 0, fuseWave: e.fuseWave || 1,
        affixes: e.elite ? e.affixes : null,
      })),
      hero: {
        level: h.level, maxLevel: h.maxLevel, maxHp: h.maxHp, hp: h.hp,
        alive: h.alive, respawnT: h.respawnT, fireCd: h.fireCd,
        dashCd: h.dashCd, novaCd: h.novaCd, invuln: h.invuln, sinceHit: h.sinceHit,
        x: h.x, y: h.y, aim: h.aim,
      },
      stats: { ...this.stats },
    };
  }

  saveRun(silent = false) {
    if (this.isStress) return false;
    if (!this.level || (this.state !== 'playing' && this.state !== 'paused')) return false;
    const ok = RunSave.write(this.serializeRun());
    if (ok) {
      this._saveAcc = 0;
      this._lastSaveAt = Date.now();
      if (!silent) UI.toast('已保存当前战斗进度', 'good');
    }
    return ok;
  }

  restoreRun() {
    const d = RunSave.load();
    if (!d) { UI.toast('未找到可恢复的存档', 'error'); return false; }
    this.loadLevel(d.levelIdx);
    this.time = typeof d.time === 'number' ? d.time : 0;
    this.speed = Number.isInteger(d.speed) && d.speed >= 1 && d.speed <= 10 ? d.speed : 1;
    this.energy = typeof d.energy === 'number' ? d.energy : this.level.energy;
    this.coreMax = typeof d.coreMax === 'number' ? d.coreMax : this.level.coreHP;
    this.coreHp = clamp(typeof d.coreHp === 'number' ? d.coreHp : this.coreMax, 1, this.coreMax);
    this.waveIdx = Math.max(0, d.waveIdx || 0);
    this.waveState = d.waveState === 'combat' ? 'combat' : 'prep';
    this.prepTimer = typeof d.prepTimer === 'number' ? d.prepTimer : this.level.interPrep;
    this.waveHpMul = typeof d.waveHpMul === 'number' ? d.waveHpMul : this.level.hpMul;
    this.waveBountyMul = typeof d.waveBountyMul === 'number' ? d.waveBountyMul : (this.level.bountyMul || 1);
    this.waveSpeedMul = typeof d.waveSpeedMul === 'number' ? d.waveSpeedMul : 1;
    this.waveAtkMul = typeof d.waveAtkMul === 'number' ? d.waveAtkMul : 1;
    this.waveCoreAtkMul = typeof d.waveCoreAtkMul === 'number' ? d.waveCoreAtkMul : 1;
    this.spawnQueue = Array.isArray(d.spawnQueue) ? d.spawnQueue.map(item => ({ t: item.t, type: item.type, portal: item.portal, elite: item.elite || null })) : [];
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = d.grid[i] ? 1 : 0;
    this.computeDirectFlow();

    this.towers = (d.towers || []).map(td => {
      const t = new Tower(td.type, td.gx, td.gy, td.maxLvl || this.maxTowerLevel);
      t.lvl = clamp(td.lvl || 1, 1, t.maxLvl);
      t.invested = typeof td.invested === 'number' ? td.invested : t.def.cost;
      t.recalc();
      t.hp = clamp(typeof td.hp === 'number' ? td.hp : t.maxHp, 1, t.maxHp);
      t.cooldown = td.cooldown || 0;
      t.angle = td.angle || -Math.PI / 2;
      t.ramp = td.ramp || 1;
      t.pool = Math.max(0, td.pool || 0);
      t.regenDelay = Math.max(0, td.regenDelay || 0);
      if (t.def.trap) { // 陷阱：恢复引爆 / 布设倒计时
        if (typeof td.fuse === 'number') t.fuse = td.fuse;
        if (typeof td.arm === 'number') t.arm = td.arm;
        t.armed = !!td.armed;
      }
      return t;
    });

    this.enemies = (d.enemies || []).map(ed => {
      const outOfBounds = ed.x < 0 || ed.x > VIEW_W || ed.y < 0 || ed.y > VIEW_H;
      const e = new Enemy(ed.type, ed.x, ed.y, this, outOfBounds ? { x: this.coreCX, y: this.coreCY } : { x: ed.x, y: ed.y }, ed.affixes);
      e.maxHp = Math.max(1, ed.maxHp || e.maxHp);
      e.hp = clamp(typeof ed.hp === 'number' ? ed.hp : e.maxHp, 1, e.maxHp);
      e.armor = ed.armor || 0;
      e.dirA = ed.dirA || 0;
      e.slow = ed.slow || 0;
      e.stun = ed.stun || 0;
      e.burn = ed.burn || 0; e.burnDps = ed.burnDps || 0;
      e.poison = ed.poison || 0; e.poisonDps = ed.poisonDps || 0;
      e.corrode = ed.corrode || 0; e.armorShred = ed.armorShred || 0;
      e.contactCd = ed.contactCd || 0;
      e.attackCd = ed.attackCd || 0.6;
      e.summonCd = ed.summonCd || 0;
      e.healCd = ed.healCd || 0;
      e.age = ed.age || 0;
      if (e.def.fuseTime) {
        if (typeof ed.fuseTimer === 'number') e.fuseTimer = clamp(ed.fuseTimer, 0.5, e.def.fuseTime);
        e.fuseActive = !!ed.fuseActive;
        if (ed.fuseDefused) e.fuseDefused = true;
        if (typeof ed.fuseDmgTaken === 'number') e.fuseDmgTaken = ed.fuseDmgTaken;
        if (typeof ed.fuseWave === 'number') { e.fuseWave = ed.fuseWave; e.fuseNeedDmg = defuseDmgForWave(ed.fuseWave); }
      }
      if (ed.type === 'boss') {
        e.lagHp = e.hp;
        e.lagWait = 0;
        e._lastBars = Math.max(1, Math.ceil(e.hp / BOSS_BAR_UNIT));
        e.barBreakT = 0;
      }
      return e;
    });

    if (d.hero) {
      const h = this.hero, hd = d.hero;
      h.level = clamp(hd.level || 1, 1, hd.maxLevel || h.maxLevel);
      if (hd.maxLevel) h.maxLevel = hd.maxLevel;
      h.maxHp = Math.max(HERO.hp, hd.maxHp || HERO.hp);
      h.hp = clamp(typeof hd.hp === 'number' ? hd.hp : h.maxHp, 0, h.maxHp);
      h.alive = hd.alive !== false && h.hp > 0;
      h.respawnT = hd.respawnT || 0;
      h.fireCd = hd.fireCd || 0;
      h.dashCd = Math.max(0, hd.dashCd || 0);
      h.novaCd = Math.max(0, hd.novaCd || 0);
      h.invuln = Math.max(0.8, hd.invuln || 0);
      h.sinceHit = hd.sinceHit || 0;
      h.aim = hd.aim || 0;
      if (h.alive && typeof hd.x === 'number' && typeof hd.y === 'number' && !this.circleBlocked(hd.x, hd.y, HERO.r * 0.65)) {
        h.x = clamp(hd.x, HERO.r, VIEW_W - HERO.r);
        h.y = clamp(hd.y, HERO.r, VIEW_H - HERO.r);
      }
    }

    if (d.stats) this.stats = { ...this.stats, ...d.stats };
    this.computeFlow();
    this.state = 'playing';
    this.buildType = null; this.selected = null;
    this._saveAcc = 0;
    UI.hideOverlay();
    UI.setupLevel(this);
    this.resize();
    this.last = performance.now();
    UI.toast(`已恢复 · ${this.level.name}${this.waveIdx ? `（第 ${this.waveIdx} 波）` : ''}`, 'good');
    SFX.play('click');
    return true;
  }

  setAutoSaveSec(sec) {
    this.autoSaveSec = sec;
    this._saveAcc = 0;
    Settings.save({ autoSaveSec: this.autoSaveSec, autoFire: this.autoFire, shakeMaxRate: this.shakeMaxRate });
  }

  setShakeMaxRate(rate) {
    this.shakeMaxRate = clamp(Math.round(rate * 2) / 2, 0, 5);
    this._shakeTokens = 1;
    this._lastShakeAt = 0;
    if (this.shakeMaxRate === 0) this.shakeMag = 0;
    Settings.save({ autoSaveSec: this.autoSaveSec, autoFire: this.autoFire, shakeMaxRate: this.shakeMaxRate });
  }

  toggleAutoFire() {
    this.autoFire = !this.autoFire;
    if (!this.autoFire && this.hero) this.hero.autoTarget = null;
    Settings.save({ autoSaveSec: this.autoSaveSec, autoFire: this.autoFire, shakeMaxRate: this.shakeMaxRate });
    UI.updateAutoFireBtn(this);
    UI.toast(this.autoFire ? '智能自瞄：开' : '智能自瞄：关（手动瞄准）', 'info');
  }

  // 英雄出生点：核心南侧，被占用时依次尝试其它相邻格
  heroSpawn() {
    const cands = [[14, 11], [12, 9], [16, 9], [14, 7], [11, 9], [17, 9], [14, 12], [12, 11], [16, 11]];
    for (const [x, y] of cands) {
      if (x >= 0 && y >= 0 && x < COLS && y < ROWS && this.grid[y * COLS + x] === 0) return { x: tileC(x), y: tileC(y) };
    }
    return { x: this.coreCX, y: this.coreCY + 80 };
  }

  portalPoint(p) {
    switch (p.side) {
      case 'left': return { x: -16, y: tileC(p.y) };
      case 'right': return { x: VIEW_W + 16, y: tileC(p.y) };
      case 'top': return { x: tileC(p.x), y: -16 };
      default: return { x: tileC(p.x), y: VIEW_H + 16 };
    }
  }

  // ==================== 寻路 / 建造检测 ====================
  isWalkable(x, y) { return this.grid[y * COLS + x] === 0; }
  // 直冲型寻路：建筑格视为可通行（走到后由拆建筑逻辑处理），只把静态地形 / 核心当障碍
  isDirectWalkable(x, y) {
    const i = y * COLS + x;
    return this.grid[i] === 0 || !this.noBuild[i];
  }
  computeDirectFlow() {
    this.directFlow.compute((x, y) => this.isDirectWalkable(x, y), this.coreTiles);
    this._directFlowDirty = false;
  }

  computeFlow() {
    this.flow.compute((x, y) => this.isWalkable(x, y), this.coreTiles);
    this.flowVersion++;
    this.chaseFlow.valid = false;
    this.chaseTimer = 0;
  }

  computeChaseFlow() {
    const gx = tileOf(this.hero.x), gy = tileOf(this.hero.y);
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return;
    this.chaseFlow.compute((x, y) => this.isWalkable(x, y), [{ x: gx, y: gy }]);
  }

  // 假设在 (gx, gy) 放置建筑后，所有传送门与英雄仍能连通核心
  pathOKAfter(gx, gy) {
    const i = gy * COLS + gx;
    this.grid[i] = 1;
    this._tmpFlow.compute((x, y) => this.isWalkable(x, y), this.coreTiles);
    this.grid[i] = 0;
    for (const p of this.level.portals) if (this._tmpFlow.at(p.x, p.y) < 0) return false;
    const h = this.hero;
    if (h && h.alive && this._tmpFlow.at(tileOf(h.x), tileOf(h.y)) < 0) return false;
    return true;
  }

  validatePlace(gx, gy) {
    if (this.buildType && !TowerTuning.isEnabled(this.buildType)) return { ok: false, reason: '该建筑已禁用' };
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return { ok: false, reason: '超出区域' };
    const i = gy * COLS + gx;
    if (this.noBuild[i]) return { ok: false, reason: '此处无法建造' };
    if (this.grid[i] !== 0) return { ok: false, reason: '已有建筑' };
    if (this.towerAt(gx, gy)) return { ok: false, reason: '已有建筑' }; // 陷阱不写入格子，需单独查重
    // 陷阱与地表区域不占格、不挡路：可以直接放在怪物行进路线上
    const bd = TOWERS[this.buildType];
    if (bd && (bd.trap || bd.field)) return { ok: true, reason: '' };
    if (this.enemies.some(e => !e.dead && tileOf(e.x) === gx && tileOf(e.y) === gy)) return { ok: false, reason: '敌人阻挡' };
    if (this.hero.alive && tileOf(this.hero.x) === gx && tileOf(this.hero.y) === gy) return { ok: false, reason: '英雄在此' };
    if (!this.pathOKAfter(gx, gy)) return { ok: false, reason: '不能堵死通往核心的路线' };
    return { ok: true, reason: '' };
  }

  // 带缓存的检测（供放置预览每帧调用）
  checkPlace(gx, gy) {
    const c = this._ghost;
    if (c && c.gx === gx && c.gy === gy && c.version === this.flowVersion && c.heroOk === this.heroOn(gx, gy)) return c.result;
    const result = this.validatePlace(gx, gy);
    this._ghost = { gx, gy, version: this.flowVersion, heroOk: this.heroOn(gx, gy), result };
    return result;
  }
  heroOn(gx, gy) { return this.hero.alive && tileOf(this.hero.x) === gx && tileOf(this.hero.y) === gy; }

  towerAt(gx, gy) {
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return null;
    for (const t of this.towers) if (!t.dead && t.gx === gx && t.gy === gy) return t;
    return null;
  }

  // ==================== 建造 ====================
  setBuildType(type) {
    if (type && !TowerTuning.isEnabled(type)) type = null;
    this.buildType = type;
    if (type) this.select(null);
    UI.updateBuildBar(this);
    if (type) SFX.play('click');
  }

  select(t) {
    this.selected = t;
    UI.updateTowerPanel(this, true);
  }

  placeTower(gx, gy) {
    if (this.state !== 'playing' || !this.buildType) return false;
    const def = TOWERS[this.buildType];
    const v = this.validatePlace(gx, gy);
    if (!v.ok) { UI.toast(v.reason, 'error'); SFX.play('error'); return false; }
    if (this.energy < def.cost) { UI.toast('能量不足', 'error'); SFX.play('error'); return false; }
    this.energy -= def.cost;
    const t = new Tower(this.buildType, gx, gy, def.maxLvl || this.maxTowerLevel);
    if (this.isStress) this.applyStressHP(t);
    this.towers.push(t);
    // 陷阱与地表不写入格子，无需重算流场
    if (!def.trap && !def.field) {
      this.grid[gy * COLS + gx] = 1;
      this.computeFlow();
    }
    this.stats.built++;
    this.rings.push({ x: t.cx, y: t.cy, r0: 30, r1: 8, t: 0, dur: 0.35, color: def.color, width: 2 });
    this.spawnBurst(t.cx, t.cy, def.color, 10, 120, 0.4, 2);
    SFX.play('build');
    if (def.manual && !this._manualHintShown) {
      this._manualHintShown = true;
      UI.toast(`${def.name}：点击选中它，再左键点击射程内的位置实施打击 · 冷却 ${fmtTuning(t.stats.cd, 'int')} 秒`, 'warn');
    }
    return true;
  }

  // 建筑数值被修改（设置页 / 导入）：重算已建建筑的属性（保持血量与冷却比例），并刷新建造栏与面板
  onTuningChanged() {
    for (const t of this.towers) {
      if (t.dead) continue;
      const hpRatio = t.maxHp ? t.hp / t.maxHp : 1;
      const cdTotal = t.stats.cd, cdRatio = cdTotal ? t.cooldown / cdTotal : 0;
      t.recalc();
      if (this.isStress) this.applyStressHP(t);
      else t.hp = clamp(hpRatio * t.maxHp, 1, t.maxHp);
      if (cdTotal) t.cooldown = cdRatio * t.stats.cd;
    }
    if (this.buildType && !TowerTuning.isEnabled(this.buildType)) this.setBuildType(null);
    if (this.state === 'playing' || this.state === 'paused') {
      UI.buildSlots(this);
      UI.updateBuildBar(this);
      UI.updateTowerPanel(this, true);
    }
  }

  // 怪物属性 / 无尽成长曲线被修改：之后生成的敌人与新波次立即按新数值结算；仅刷新界面
  onMonsterTuningChanged() {
    if (this.state === 'playing' || this.state === 'paused') {
      UI.updateBuildBar(this);
      UI.updateTowerPanel(this, true);
    }
  }

  removeTower(t, destroyed) {
    const i = this.towers.indexOf(t);
    if (i >= 0) this.towers.splice(i, 1);
    if (!t.def.trap && !t.def.field) {
      this.grid[t.gy * COLS + t.gx] = 0;
      this.computeFlow();
    }
    if (this.selected === t) this.select(null);
    if (destroyed) {
      this.spawnExplosion(t.cx, t.cy, 36, COLORS.orange);
      this.spawnDebris(t.cx, t.cy, t.def.color);
      UI.toast(`${t.def.name} 被摧毁`, 'error');
      SFX.play('explode');
      this.shake(5);
    }
  }

  onTowerDestroyed(t) { this.removeTower(t, true); }

  upgradeSelected() {
    const t = this.selected;
    if (!t || t.dead || this.state !== 'playing') return;
    const cost = t.upgradeCost;
    if (cost === null) { UI.toast('已是最高等级', 'info'); return; }
    if (this.energy < cost) { UI.toast('能量不足', 'error'); SFX.play('error'); return; }
    this.energy -= cost; t.invested += cost; t.lvl++; t.recalc();
    if (this.isStress) this.applyStressHP(t);
    this.rings.push({ x: t.cx, y: t.cy, r0: 34, r1: 6, t: 0, dur: 0.4, color: COLORS.white, width: 2 });
    this.spawnBurst(t.cx, t.cy, t.def.color, 12, 140, 0.45, 2);
    SFX.play('upgrade');
    UI.updateTowerPanel(this, true);
  }

  sellSelected() {
    const t = this.selected;
    if (!t || t.dead || this.state !== 'playing') return;
    const v = t.sellValue;
    this.energy += v;
    UI.toast(`出售 ${t.def.name} +${v} 能量`, 'info');
    SFX.play('sell');
    this.spawnBurst(t.cx, t.cy, COLORS.amber, 8, 100, 0.4, 2);
    this.removeTower(t, false);
  }

  // 无尽模式：消耗能量修复核心
  repairCost() { return 40 + 8 * this.waveIdx; }

  repairCore() {
    if (this.state !== 'playing' || !this.isEndless) return;
    if (this.coreHp >= this.coreMax) { UI.toast('核心完好无损', 'info'); return; }
    const cost = this.repairCost();
    if (this.energy < cost) { UI.toast('能量不足', 'error'); SFX.play('error'); return; }
    this.energy -= cost;
    this.coreHp = Math.min(this.coreMax, this.coreHp + ENDLESS.repairHp);
    this.rings.push({ x: this.coreCX, y: this.coreCY, r0: 70, r1: 30, t: 0, dur: 0.5, color: COLORS.lime, width: 3 });
    this.addFloat(this.coreCX, this.coreCY - 56, `核心 +${ENDLESS.repairHp}`, COLORS.lime, 14);
    SFX.play('upgrade');
  }

  upgradeHero() {
    if (this.state !== 'playing') return;
    const h = this.hero;
    const cost = h.upgradeCost;
    if (cost === null) { UI.toast('英雄已达最高等级', 'info'); return; }
    if (this.energy < cost) { UI.toast('能量不足', 'error'); SFX.play('error'); return; }
    this.energy -= cost;
    h.level++; h.recalc();
    this.rings.push({ x: h.x, y: h.y, r0: 6, r1: 70, t: 0, dur: 0.5, color: COLORS.cyan, width: 3 });
    this.addFloat(h.x, h.y - 24, `英雄 Lv.${h.level}`, COLORS.cyan, 14);
    SFX.play('heroUp');
  }

  // ==================== 查询（空间网格加速） ====================
  rebuildEnemyGrid() {
    const g = this.enemyGrid;
    g.clear();
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.dead) g.insert(e);
    }
  }

  queryEnemiesRadius(x, y, r) {
    return this.enemyGrid.queryRadius(x, y, r);
  }

  queryEnemiesRect(x1, y1, x2, y2, pad) {
    return this.enemyGrid.queryRect(x1, y1, x2, y2, pad);
  }

  findTarget(x, y, range, mode) {
    let best = null, bestKey = Infinity;
    const cluster = mode === 'cluster';
    const cands = this.enemyGrid.queryRadius(x, y, range + 28);
    const nCands = cands.length;
    if (!nCands) return null;
    const g = this.enemyGrid;
    for (let i = 0; i < nCands; i++) {
      const e = cands[i];
      if (e.dead) continue;
      const dx = e.x - x, dy = e.y - y;
      const rr = range + e.r;
      if (dx * dx + dy * dy > rr * rr) continue;
      // Boss 视为领先 4 格，让炮塔优先集火
      let key = e.progress - (e.type === 'boss' ? 4 : 0);
      if (mode === 'heavy') {
        key -= e.elite ? 4 : 0; // 裂解光束：精英同样优先 4 格
      } else if (cluster) {
        // 仅检查 3×3 邻格并凑满 8 个即提前终止，避免 O(E²)
        let n = 0;
        const cx = clamp((e.x / g.cell) | 0, 0, g.cols - 1);
        const cy = clamp((e.y / g.cell) | 0, 0, g.rows - 1);
        const c0 = cx > 0 ? cx - 1 : 0, c1 = cx < g.cols - 1 ? cx + 1 : g.cols - 1;
        const r0 = cy > 0 ? cy - 1 : 0, r1 = cy < g.rows - 1 ? cy + 1 : g.rows - 1;
        outer: for (let ry = r0; ry <= r1; ry++) {
          const row = ry * g.cols;
          for (let rx = c0; rx <= c1; rx++) {
            const b = g.buckets[row + rx];
            for (let k = 0; k < b.length; k++) {
              const o = b[k];
              if (o.dead) continue;
              const ox = o.x - e.x, oy = o.y - e.y;
              if (ox * ox + oy * oy < 3600) {
                n++;
                if (n >= 8) break outer;
              }
            }
          }
        }
        key = -n * 1000 + e.progress;
      }
      if (key < bestKey) { bestKey = key; best = e; }
    }
    return best;
  }

  nearestBuilding(x, y, range) {
    let best = null, bd = range;
    for (const t of this.towers) {
      if (t.dead || t.def.trap || t.def.field) continue; // 陷阱埋于地下、地表无实体阻挡，不会被怪物锁定攻击
      const d = dist(x, y, t.cx, t.cy);
      if (d <= bd) { bd = d; best = t; }
    }
    return best;
  }

  // 护盾吸收伤害，返回剩余伤害
  absorbShield(x, y, amount, exclude, rad) {
    for (const t of this.towers) {
      if (t.dead || t === exclude || t.type !== 'shield' || t.pool <= 0) continue;
      if (dist(t.cx, t.cy, x, y) - rad > t.stats.range) continue;
      const use = Math.min(t.pool, amount);
      t.pool -= use; amount -= use; t.regenDelay = 4;
      this.rings.push({ x, y, r0: rad + 12, r1: rad + 2, t: 0, dur: 0.3, color: COLORS.blue, width: 2 });
      SFX.play('shield');
      if (amount <= 0) break;
    }
    return amount;
  }

  coreShieldTotal() {
    let s = 0;
    for (const t of this.towers) {
      if (t.dead || t.type !== 'shield') continue;
      if (dist(t.cx, t.cy, this.coreCX, this.coreCY) - 60 <= t.stats.range) s += t.pool;
    }
    return s;
  }

  pointBlocked(px, py) {
    const gx = tileOf(px), gy = tileOf(py);
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return false;
    return this.grid[gy * COLS + gx] !== 0;
  }
  circleBlocked(x, y, r) {
    const k = r * 0.7071;
    return this.pointBlocked(x + r, y) || this.pointBlocked(x - r, y) || this.pointBlocked(x, y + r) || this.pointBlocked(x, y - r)
      || this.pointBlocked(x + k, y + k) || this.pointBlocked(x - k, y + k) || this.pointBlocked(x + k, y - k) || this.pointBlocked(x - k, y - k);
  }

  // 精确「圆 vs 实心瓦片矩形」碰撞解算：逐格做最小位移推离（MTV）后立即更新位置，
  // 避免多面墙推力相加产生抵消/斜推；迭代 4 次即可完全贴合所有墙面
  resolveCircleWalls(x, y, r) {
    const startX = x, startY = y;
    for (let iter = 0; iter < 4; iter++) {
      let anyPen = false;
      const gx0 = Math.max(0, tileOf(x - r - 2)), gx1 = Math.min(COLS - 1, tileOf(x + r + 2));
      const gy0 = Math.max(0, tileOf(y - r - 2)), gy1 = Math.min(ROWS - 1, tileOf(y + r + 2));
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          if (!this.grid[gy * COLS + gx]) continue;
          const L = gx * TILE, T = gy * TILE, R = L + TILE, B = T + TILE;
          const cx = clamp(x, L, R), cy = clamp(y, T, B);
          const dx = x - cx, dy = y - cy;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r * r) continue;
          anyPen = true;
          if (d2 < 1e-8) {
            // 圆心落在瓦片矩形内部：推向最近外边缘并留出 r 余量
            const dl = x - L, dr = R - x, dt = y - T, db = B - y;
            const m = Math.min(dl, dr, dt, db);
            if (m === dl) x = L - r - 0.05;
            else if (m === dr) x = R + r + 0.05;
            else if (m === dt) y = T - r - 0.05;
            else y = B + r + 0.05;
          } else {
            const d = Math.sqrt(d2);
            const pen = r - d + 0.02;
            x += (dx / d) * pen;
            y += (dy / d) * pen;
          }
        }
      }
      if (!anyPen) break;
    }
    return { x, y, moved: Math.hypot(x - startX, y - startY) > 0.001 };
  }
  coreDist(x, y) {
    const L = this.core.x * TILE, T = this.core.y * TILE;
    const R = L + this.core.w * TILE, B = T + this.core.h * TILE;
    return Math.hypot(Math.max(L - x, 0, x - R), Math.max(T - y, 0, y - B));
  }

  // ==================== 事件 ====================
  enemyLeak(e) {
    e.dead = true;
    // 漏怪核心伤害使用独立封顶的倍率（e.coreAtk），不随 999 倍攻击倍率无限膨胀
    this.damageCore(e.def.coreDmg * (e.coreAtk != null ? e.coreAtk : e.atk));
    this.spawnBurst(e.x, e.y, e.def.color, 10, 160, 0.4, 2.5);
    this.stats.leaks++;
  }

  bomberExplode(e) {
    e.dead = true;
    const h = this.hero;
    if (h.alive && dist(h.x, h.y, e.x, e.y) < e.def.explodeR + HERO.r) h.takeDamage(e.def.explode * e.atk, this);
    this.spawnExplosion(e.x, e.y, e.def.explodeR * 0.7, e.def.color);
    this.shake(6);
  }

  onEnemyKilled(e) {
    const bounty = Math.round(e.def.bounty * this.waveBountyMul * (e.elite ? ELITE.bountyMul : 1));
    this.energy += bounty; this.stats.kills++; this.stats.earned += bounty;
    this.addFloat(e.x, e.y - e.r - 4, `+${bounty}`, e.elite ? ELITE.color : COLORS.amber, e.elite ? 14 : 12);
    const big = e.type === 'boss';
    this.spawnBurst(e.x, e.y, e.elite ? ELITE.color : e.def.color, big ? 40 : e.elite ? 20 : 8, big ? 260 : 150, 0.5, 2.6);
    if (big) { this.spawnExplosion(e.x, e.y, 90, e.def.color); this.shake(10); this.addFloat(e.x, e.y - 30, '泰坦已被消灭', COLORS.lime, 16); }
    else if (e.elite) { this.shake(4); this.addFloat(e.x, e.y - e.r - 18, '精英击杀', ELITE.color, 13); }
    SFX.play('kill');
  }

  damageCore(amount) {
    const left = this.absorbShield(this.coreCX, this.coreCY, amount, null, 60);
    this.coreFlash = 1;
    if (left <= 0) { this.addFloat(this.coreCX, this.coreCY - 56, `护盾 -${amount}`, COLORS.blue, 13); return; }
    this.coreHp -= left;
    this.shake(7);
    this.addFloat(this.coreCX, this.coreCY - 56, `核心 -${left}`, COLORS.red, 15);
    this.rings.push({ x: this.coreCX, y: this.coreCY, r0: 70, r1: 20, t: 0, dur: 0.4, color: COLORS.red, width: 3 });
    SFX.play('leak');
    if (this.coreHp <= 0) { this.coreHp = 0; this.defeat(); }
  }

  healerPulse(h) {
    let n = 0;
    const cands = this.queryEnemiesRadius(h.x, h.y, h.def.healR + 30);
    for (let i = 0; i < cands.length && n < 3; i++) {
      const e = cands[i];
      if (e.dead || e === h || e.hp >= e.maxHp) continue;
      if (dist(e.x, e.y, h.x, h.y) > h.def.healR + e.r) continue;
      e.hp = Math.min(e.maxHp, e.hp + h.def.heal);
      this.healLinks.push({ x1: h.x, y1: h.y, x2: e.x, y2: e.y, t: 0, dur: 0.4, color: h.def.color });
      this.particles.push({ x: e.x, y: e.y - 8, vx: 0, vy: -30, life: 0.5, max: 0.5, size: 5, color: h.def.color, type: 'heal' });
      n++;
    }
  }

  bossSummon(b) {
    for (let i = 0; i < b.def.summon; i++) {
      const a = rand(TAU);
      const e = new Enemy('crawler', b.x + Math.cos(a) * (b.r + 8), b.y + Math.sin(a) * (b.r + 8), this, { x: b.x, y: b.y });
      const res = this.resolveCircleWalls(e.x, e.y, e.r * 0.88);
      e.x = res.x; e.y = res.y;
      e.dirA = a;
      this.enemies.push(e);
    }
    this.rings.push({ x: b.x, y: b.y, r0: 10, r1: 70, t: 0, dur: 0.5, color: b.def.color, width: 3 });
    this.addFloat(b.x, b.y - b.r - 10, '召唤', b.def.color, 12);
  }

  // ==================== 波次 ====================
  updateWaves(dt) {
    if (this.isStress) { this.updateStress(); return; }
    while (this.spawnQueue.length && this.spawnQueue[0].t <= this.time) this.spawnEnemy(this.spawnQueue.shift());
    if (this.waveState === 'prep') {
      this.prepTimer -= dt;
      if (this.prepTimer <= 0) this.beginWave();
    } else if (!this.spawnQueue.length && !this.enemies.some(e => !e.dead)) {
      if (!this.hasNextWave()) { this.victory(); return; }
      this.waveState = 'prep';
      this.prepTimer = this.level.interPrep;
      const bonus = this.isEndless ? 15 + this.waveIdx * 3 : 15 + this.waveIdx * 5;
      this.energy += bonus; this.stats.earned += bonus;
      UI.toast(`第 ${this.waveIdx} 波已肃清 · 奖励 +${bonus} 能量`, 'good');
      this.saveRun(true);
    }
  }

  // 无尽模式第 n 波的敌人强化倍率（移速 / 攻击还会计入当局已进行的时间），血量 / 攻击趋近 999 倍上限；漏怪核心伤害单独封顶
  endlessThreat(n) {
    const m = this.time / 60, E = ENDLESS;
    return {
      hp: endlessHpMul(n),
      speed: 1 + endlessRamp(n, m, E.speedCap, E.speedRampTau, E.speedTimeCap, E.speedPerMin),
      atk: endlessAtkMul(n, m),
      coreAtk: endlessCoreAtkMul(n),
    };
  }

  beginWave() {
    if (this.isStress) return;
    const L = this.level;
    if (!this.hasNextWave()) return;
    const wi = this.waveIdx;
    // 战役：血量线性递增；无尽：血量趋近上限，移速 / 攻击随波次与时间提升并封顶，赏金只缓慢追赶
    if (this.isEndless) {
      const th = this.endlessThreat(wi + 1);
      this.waveHpMul = th.hp; this.waveSpeedMul = th.speed; this.waveAtkMul = th.atk; this.waveCoreAtkMul = th.coreAtk;
      this.waveBountyMul = Math.min(2, 1 + Math.max(0, 0.03 * (wi + 1 - ENDLESS_BOUNTY_FROM)));
    } else {
      this.waveHpMul = L.hpMul * (1 + L.waveScale * wi);
      this.waveBountyMul = L.bountyMul;
      this.waveSpeedMul = 1; this.waveAtkMul = 1; this.waveCoreAtkMul = 1;
    }
    const wave = this.waveAt(wi);
    const q = this.buildQueue(wi);
    const elites = this.planElites(q, wi + 1);
    for (const it of q) it.t += this.time;
    this.spawnQueue = q;
    this.waveIdx++;
    this.waveState = 'combat';
    this.announce = { text: this.waveTitle(wi), sub: this.waveSummary(wave) + (elites ? `   精英 ×${elites}` : ''), t: 0, dur: 3, color: COLORS.red };
    SFX.play('wave');
  }

  // 一波敌人的构成描述
  waveSummary(wave) {
    const summary = {};
    for (const grp of wave) summary[grp.type] = (summary[grp.type] || 0) + grp.count;
    return Object.keys(summary).map(k => `${ENEMIES[k].name} ×${summary[k]}`).join('   ');
  }

  // 第 i 波的出生队列（t 为波内相对时间），供开波与“下一波预览”共用
  buildQueue(i) {
    const L = this.level, q = [];
    this.waveAt(i).forEach((grp, gi) => {
      for (let k = 0; k < grp.count; k++) {
        const portal = typeof grp.portal === 'number' ? grp.portal : (k + gi) % L.portals.length;
        q.push({ t: grp.delay + k * grp.gap, type: grp.type, portal });
      }
    });
    q.sort((a, b) => a.t - b.t);
    return q;
  }

  // 第 n 波的精英规则：无尽随波数持续提升概率、保底数量与多词条概率并封顶；战役取关卡配置
  eliteCfg(n) {
    if (this.isEndless) {
      if (n < ELITE.endlessFrom) return null;
      const t = n - ELITE.endlessFrom;
      const chance = Math.min(ELITE.chanceCap, ELITE.chance + ELITE.chanceK * Math.sqrt(t));
      const min = Math.min(ELITE.chanceMax, ELITE.minBase + Math.floor(n / ELITE.minEvery));
      const double = n >= ELITE.doubleFrom ? Math.min(ELITE.doubleCap, ELITE.doubleChance + (n - ELITE.doubleFrom) * ELITE.doubleStep) : 0;
      const triple = n >= ELITE.tripleFrom ? Math.min(ELITE.tripleCap, ELITE.tripleChance + (n - ELITE.tripleFrom) * ELITE.tripleStep) : 0;
      return { chance, min, double, triple };
    }
    const c = this.level.elite;
    if (!c || n < c.from) return null;
    return { chance: c.chance, min: c.min || 1, double: c.double || 0, triple: c.triple || 0 };
  }

  // 为出生队列标记精英。使用固定种子，保证“下一波预览”与实际一致；返回精英数量
  planElites(q, n) {
    const cfg = this.eliteCfg(n);
    if (!cfg) return 0;
    const rnd = mulberry32(9176 + n * 617 + (this.isEndless ? 0 : this.levelIdx * 97));
    const idx = [];
    for (let i = 0; i < q.length; i++) if (q[i].type !== 'boss') idx.push(i);
    if (!idx.length) return 0;
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp;
    }
    // 数量取期望值 ±1：战役波次种子固定，逐个掷骰会让偶发的高波动永久固化成“整波精英”
    const eligible = idx.length;
    const expect = Math.min(eligible, cfg.min + Math.max(0, eligible - cfg.min) * cfg.chance);
    let quota = Math.floor(expect);
    if (rnd() < expect - quota) quota++;
    for (let k = 0; k < quota; k++) {
      // 词条数量：高波数可能出现双 / 三词条
      let num = 1;
      const r = rnd();
      if (cfg.triple && r < cfg.triple) num = 3;
      else if (cfg.double && r < cfg.triple + cfg.double) num = 2;
      const keys = ['slow', 'stun', 'pull'];
      for (let i = keys.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = keys[i]; keys[i] = keys[j]; keys[j] = tmp;
      }
      q[idx[k]].elite = keys.slice(0, num);
    }
    return quota;
  }

  // 某一波的精英数量与词条构成（用于“下一波预览”）
  eliteBrief(i) {
    const q = this.buildQueue(i);
    const count = this.planElites(q, i + 1);
    if (!count) return null;
    const affixes = {};
    for (const it of q) if (it.elite) for (const a of it.elite) affixes[a] = (affixes[a] || 0) + 1;
    return { count, affixes };
  }

  // 当前（准备阶段为下一波）的敌人强化读数
  threatLabel() {
    const th = this.endlessThreat(this.waveState === 'combat' ? this.waveIdx : this.waveIdx + 1);
    const pct = v => `+${Math.round((v - 1) * 100)}%`;
    return `血量 ×${th.hp.toFixed(1)} · 移速 ${pct(th.speed)} · 攻击 ×${th.atk.toFixed(1)} · 漏怪核心伤害 ×${th.coreAtk.toFixed(2)}`;
  }

  // 是否还有下一波（无尽模式始终有）
  hasNextWave() { return this.isEndless || this.waveIdx < this.level.waves.length; }

  // 第 i 波（从 0 开始）的敌人构成；无尽模式按需生成并缓存
  waveAt(i) {
    if (!this.isEndless) return this.level.waves[i];
    if (!this._endlessWaves[i]) this._endlessWaves[i] = endlessWave(i + 1);
    return this._endlessWaves[i].groups;
  }

  // 波次横幅标题
  waveTitle(i) {
    if (!this.isEndless) return `第 ${i + 1} 波 来袭`;
    this.waveAt(i);
    return `第 ${i + 1} 波 · ${this._endlessWaves[i].name}`;
  }

  callNextWave() {
    if (this.state !== 'playing' || this.waveState !== 'prep') return;
    const bonus = Math.round(this.prepTimer * 2);
    if (bonus > 0) {
      this.energy += bonus; this.stats.earned += bonus;
      UI.toast(`提前来袭 · 奖励 +${bonus} 能量`, 'good');
    }
    this.beginWave();
  }

  spawnEnemy(item) {
    const p = this.level.portals[item.portal];
    const sp = this.portalPoint(p);
    const entry = { x: tileC(p.x), y: tileC(p.y) };
    const e = new Enemy(item.type, sp.x, sp.y, this, entry, item.elite);
    this.enemies.push(e);
    p.flash = 1;
    this.rings.push({ x: entry.x, y: entry.y, r0: 4, r1: 30, t: 0, dur: 0.4, color: COLORS.red, width: 2 });
    if (e.elite) {
      this.addFloat(entry.x, entry.y - 30, '精英', ELITE.color, 14);
      SFX.play('elite');
      if (!this._eliteSeen) {
        this._eliteSeen = true;
        UI.toast(`精英敌人：${e.affixes.map(a => ELITE_AFFIXES[a].name).join('、')}，头顶徽记标示其免疫的控制`, 'warn');
      }
    }
  }

  // ==================== 陷阱 ====================
  // 陷阱爆破：对范围内敌人结算真实伤害，精英 / Boss 受到其最大生命百分比的伤害上限约束
  trapBlast(t, groundOnly) {
    const s = t.stats, d = t.def;
    const cands = this.queryEnemiesRadius(t.cx, t.cy, s.range + 30);
    let hits = 0;
    for (let i = 0; i < cands.length; i++) {
      const e = cands[i];
      if (e.dead || (groundOnly && e.fly)) continue;
      if (dist(t.cx, t.cy, e.x, e.y) > s.range + e.r) continue;
      const cap = e.type === 'boss' ? d.bossCap : e.elite ? d.eliteCap : 1;
      e.takeDamage(Math.min(s.dmg, e.maxHp * cap), this, { ignoreArmor: true });
      hits++;
    }
    return hits;
  }

  // 引爆陷阱：先结算伤害与特效，再延后到帧末清理（不能在遍历 towers 时直接 splice）
  detonateTrap(t, groundOnly) {
    if (t.dead) return;
    const hits = this.trapBlast(t, groundOnly), big = t.type === 'bomb';
    this.spawnExplosion(t.cx, t.cy, t.stats.range, t.def.color);
    this.rings.push({ x: t.cx, y: t.cy, r0: 10, r1: t.stats.range * 1.25, t: 0, dur: 0.5, color: t.def.color, width: big ? 6 : 4 });
    if (big) this.rings.push({ x: t.cx, y: t.cy, r0: 4, r1: t.stats.range * 0.8, t: 0, dur: 0.3, color: COLORS.white, width: 3 });
    this.shake(big ? 11 : 6);
    if (!hits) this.addFloat(t.cx, t.cy - 22, '落空', COLORS.dim, 12);
    SFX.play(big ? 'nuke' : 'mine');
    t.dead = true;
    this._trapSweep = true;
    if (this.selected === t) this.select(null);
  }

  // ==================== 特效（高密度自动节流，防止画面洗白与 GPU 过绘） ====================
  spawnBurst(x, y, color, n, speed = 160, life = 0.5, size = 2.5) {
    if (this.particles.length > 360) return;
    if (this.enemies.length > 70 || this.towers.length > 40) n = Math.max(2, Math.ceil(n * 0.45));
    else if (this.enemies.length > 35) n = Math.max(2, Math.ceil(n * 0.7));
    for (let i = 0; i < n; i++) {
      const a = rand(TAU), s = rand(speed * 0.3, speed);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(life * 0.5, life), max: life, size: rand(size * 0.6, size), color, type: 'spark' });
    }
  }

  spawnExplosion(x, y, r, color) {
    if (this.rings.length < 45) {
      this.rings.push({ x, y, r0: 6, r1: r, t: 0, dur: 0.35, color, width: 3 });
      this.rings.push({ x, y, r0: 2, r1: r * 0.6, t: 0, dur: 0.2, color: COLORS.white, width: 2 });
    }
    this.spawnBurst(x, y, color, Math.round(r / 2.8), r * 3.6, 0.45, 2.6);
    this.spawnBurst(x, y, COLORS.white, 4, r * 2.8, 0.22, 1.8);
    const dense = this.enemies.length > 60 || this.particles.length > 260;
    if (!dense) {
      for (let i = 0; i < 3; i++) {
        this.particles.push({ x: x + rand(-r / 3, r / 3), y: y + rand(-r / 3, r / 3), vx: rand(-30, 30), vy: rand(-40, -10), life: 0.6, max: 0.6, size: r * 0.22, color: '#3a3f52', type: 'smoke' });
      }
    }
    if (this.particles.length < 380) {
      this.particles.push({ x, y, vx: 0, vy: 0, life: 0.12, max: 0.12, size: r * 0.95, color, type: 'flash' });
    }
  }

  spawnDebris(x, y, color) {
    const cnt = this.particles.length > 300 ? 3 : 6;
    for (let i = 0; i < cnt; i++) {
      this.particles.push({ x, y, vx: rand(-160, 160), vy: rand(-220, -60), grav: 500, life: rand(0.5, 0.9), max: 0.9, size: rand(3, 6), color, type: 'debris', rot: rand(TAU), vr: rand(-8, 8) });
    }
  }

  addFloat(x, y, text, color, size = 12) {
    if (this.floats.length > 40) this.floats.shift();
    this.floats.push({ x: x + rand(-8, 8), y, text, color, t: 0, dur: 1, size });
  }

  // 屏幕抖动（带真实时间令牌桶频率上限，防止后期导弹与爆炸导致持续高频抖动）
  shake(m) {
    if (this.shakeMaxRate <= 0) { this.shakeMag = 0; return; }
    const now = performance.now();
    if (now - this._lastShakeAt < 120) return;
    if (this._lastShakeAt > 0) {
      const intervalMs = 1000 / this.shakeMaxRate;
      this._shakeTokens = Math.min(1, this._shakeTokens + (now - this._lastShakeAt) / intervalMs);
    }
    if (this._shakeTokens < 1) return;
    this._shakeTokens -= 1;
    this._lastShakeAt = now;
    this.shakeMag = Math.min(14, Math.max(this.shakeMag, m));
  }

  updateEffects(dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.grav) p.vy += p.grav * dt;
      if (p.rot !== undefined) p.rot += p.vr * dt;
      const drag = 1 - Math.min(1, 3 * dt);
      p.vx *= drag; p.vy *= drag;
    }
    for (const arr of [this.rings, this.beams, this.arcs, this.floats, this.healLinks]) for (const o of arr) o.t += dt;
    this.particles = this.particles.filter(p => p.life > 0);
    this.rings = this.rings.filter(o => o.t < o.dur);
    this.beams = this.beams.filter(o => o.t < o.dur);
    this.arcs = this.arcs.filter(o => o.t < o.dur);
    this.floats = this.floats.filter(o => o.t < o.dur);
    this.healLinks = this.healLinks.filter(o => o.t < o.dur);
    if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
    if (this.rings.length > 45) this.rings.splice(0, this.rings.length - 45);
    if (this.beams.length > 60) this.beams.splice(0, this.beams.length - 60);
    if (this.arcs.length > 40) this.arcs.splice(0, this.arcs.length - 40);
  }

  // 敌人之间的体积分离力（保留怪物体积碰撞，但避免对称后推堵死路口）：
  // 1) 按半径平方（质量）分配推离权重，大怪不易被小怪挤飞；
  // 2) 推离时直接做墙体碰撞约束，绝不把同伴推向墙里；
  // 3) 若两只怪面对面/紧挨导致纯后退无法脱困，增加一点「向右绕行」的切向偏置，模拟行人错身；
  // 4) 最终对每个敌人统一过一次 resolveCircleWalls，杜绝重叠堆叠挤进实心格。
  separate() {
    const g = this.enemyGrid;
    const moved = [];
    const applyPush = (e1, e2) => {
      if (e1.dead || e2.dead || e1.fly !== e2.fly) return;
      const dx = e1.x - e2.x, dy = e1.y - e2.y;
      const min = (e1.r + e2.r) * 0.92;
      let d2 = dx * dx + dy * dy;
      if (d2 >= min * min) return;
      let d = Math.sqrt(d2);
      let ux, uy;
      if (d < 0.001) {
        const a = (e1.phase || 0) * 3 + e1.x;
        ux = Math.cos(a); uy = Math.sin(a); d = 0.01;
      } else { ux = dx / d; uy = dy / d; }
      const overlap = min - d;
      const m1 = (e1.r || 10) * (e1.r || 10), m2 = (e2.r || 10) * (e2.r || 10);
      const w1 = m2 / (m1 + m2), w2 = m1 / (m1 + m2);
      // 切向绕行分量：把正对头顶撞的力转成一部分横向错开力，消除“面对面顶牛互堵”
      const side = (e1.phase || 0) >= (e2.phase || 0) ? 1 : -1;
      const tx = -uy * 0.3 * side, ty = ux * 0.3 * side;
      const pushCoef = Math.min(0.3, overlap / min) * 0.7;
      let fx1 = (ux * w1 + tx * w1 * 0.6) * overlap * pushCoef;
      let fy1 = (uy * w1 + ty * w1 * 0.6) * overlap * pushCoef;
      let fx2 = (-ux * w2 - tx * w2 * 0.3) * overlap * pushCoef;
      let fy2 = (-uy * w2 - ty * w2 * 0.3) * overlap * pushCoef;
      // 关键：滤除“沿自身前进方向的反向分量”——只从侧面挤开，绝不往后推（消除拐角人流拔河死锁）
      for (const [e, fx, fy, out] of [[e1, fx1, fy1, 0], [e2, fx2, fy2, 1]]) {
        if (e._mvDx !== undefined && (e._mvDx || e._mvDy)) {
          const ml = Math.hypot(e._mvDx, e._mvDy);
          const md1 = e._mvDx / ml, md2 = e._mvDy / ml;
          const p = fx * md1 + fy * md2;
          if (p < 0) {
            const nx = fx - p * md1, ny = fy - p * md2;
            e.pushX += nx; e.pushY += ny;
          } else { e.pushX += fx; e.pushY += fy; }
        } else { e.pushX += fx; e.pushY += fy; }
      }
      moved.push(e1, e2);
    };
    // 使用空间网格查询每只怪周围同伴（比原固定邻格遍历更少漏判跨格重叠）
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) {
      const e1 = es[i];
      if (e1.dead) continue;
      const near = g.queryRadius(e1.x, e1.y, e1.r + 26);
      let cnt = 0;
      for (let j = 0; j < near.length && cnt < 10; j++) {
        if (near[j] === e1) continue;
        applyPush(e1, near[j]);
        cnt++;
      }
    }
    // 将累积的分离推力写入位置，并解算墙体碰撞防止推进墙内
    const seen = new Set();
    for (const e of moved) {
      if (e.dead || seen.has(e)) continue;
      seen.add(e);
      if (Math.abs(e.pushX) < 0.01 && Math.abs(e.pushY) < 0.01) { e.pushX = 0; e.pushY = 0; continue; }
      // 分离位移上限：每帧分离推动不超过自身 0.6 倍步长，避免挤压剧烈弹跳
      const lenP = Math.hypot(e.pushX, e.pushY);
      const maxP = Math.max(0.4, (e.speed || 50) * 0.5 * (1 / 30));
      const k = lenP > maxP ? maxP / lenP : 1;
      if (e.fly) { e.x += e.pushX * k; e.y += e.pushY * k; }
      else {
        const res = this.resolveCircleWalls(e.x + e.pushX * k, e.y + e.pushY * k, Math.min(e.r * 0.86, 18));
        e.x = res.x; e.y = res.y;
      }
      e.pushX = 0; e.pushY = 0;
    }
  }

  // ==================== 主循环 ====================
  update(dt) {
    this.time += dt;
    if (this.announce) { this.announce.t += dt; if (this.announce.t > this.announce.dur) this.announce = null; }
    if (this.coreFlash > 0) this.coreFlash = Math.max(0, this.coreFlash - dt * 2.5);
    for (const p of this.level.portals) if (p.flash > 0) p.flash = Math.max(0, p.flash - dt * 1.5);
    this.shakeMag = Math.max(0, this.shakeMag - dt * 28);

    this.updateWaves(dt);
    if (this.state !== 'playing') return;

    this.rebuildEnemyGrid();
    this.hero.update(dt, this);
    this.chaseTimer -= dt;
    if (this.chaseTimer <= 0) {
      this.chaseTimer = 0.3;
      if (this.hero.alive && this.enemies.some(e => !e.dead && e.def.chaseR)) this.computeChaseFlow();
    }
    this.separate();
    for (const e of this.enemies) {
      if (!e.dead) e.update(dt, this);
    }
    // 终检：把仍停留在实心格内的地面怪平滑推到最近的空格（杜绝卡墙遗留）
    for (const e of this.enemies) {
      if (e.dead || e.fly) continue;
      if (this.pointBlocked(e.x, e.y)) {
        const r = Math.min(e.r * 0.86, 18);
        const gx = clamp(tileOf(e.x), 0, COLS - 1), gy = clamp(tileOf(e.y), 0, ROWS - 1);
        let best = null, bd = Infinity;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx, ny = gy + dy;
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
          if (this.grid[ny * COLS + nx] || this.flow.at(nx, ny) < 0) continue;
          const tx = tileC(nx), ty = tileC(ny), d = dist(e.x, e.y, tx, ty);
          if (d < bd) { bd = d; best = { x: tx, y: ty }; }
        }
        if (best) {
          const ang = Math.atan2(best.y - e.y, best.x - e.x);
          const nx = e.x + Math.cos(ang) * 95 * dt, ny = e.y + Math.sin(ang) * 95 * dt;
          const res = this.resolveCircleWalls(nx, ny, r);
          e.x = res.x; e.y = res.y;
          if (dist(e.x, e.y, best.x, best.y) < 4) { e.x = best.x; e.y = best.y; }
        }
      }
    }
    this.rebuildEnemyGrid();
    for (const t of this.towers) if (!t.dead) t.update(dt, this);
    // 引爆后的陷阱在此统一清理（避免遍历中 splice 跳过下一座建筑）
    if (this._trapSweep) { this._trapSweep = false; this.towers = this.towers.filter(t => !t.dead); }
    for (const p of this.projectiles) if (!p.dead) p.update(dt, this);
    this.updateEffects(dt);
    this.enemies = this.enemies.filter(e => !e.dead);
    this.projectiles = this.projectiles.filter(p => !p.dead);
    this.pressed.clear();
  }

  loop(now) {
    this.perf.tick(now);
    const rawFrame = now - this.last;
    this.last = now;
    try {
      this.advanceGame(rawFrame, now);
    } catch (e) {
      console.error('[neon-loop]', e);
    }
    requestAnimationFrame(t => this.loop(t));
  }

  // 推进游戏逻辑与画面（独立于 rAF，可被后台保活定时器在标签页隐藏时调用）
  advanceGame(rawFrameMs, now = performance.now()) {
    const rawDt = Math.min(0.05, rawFrameMs / 1000);
    const dt = rawDt;
    this.last = now;
    if (this.state === 'playing') {
      for (let i = 0; i < this.speed && this.state === 'playing'; i++) this.update(dt);
      if (this.state === 'playing' && this.autoSaveSec > 0) {
        this._saveAcc += rawDt;
        if (this._saveAcc >= this.autoSaveSec) {
          this._saveAcc = 0;
          this.saveRun(true);
        }
      }
    }
    if (document.hidden) return; // 后台不渲染画布，只跑逻辑
    // 菜单/暂停时画面冻结，不再逐帧重绘画布（2K 下省掉整块画布上传与半透明覆盖层合成），只在切换后补绘几帧
    if (this.state === 'playing' || this.state === 'victory' || this.state === 'defeat' || this._needsRender > 0) {
      if (this._needsRender > 0) this._needsRender--;
      this.renderer.frame(this);
    }
    UI.updateBossBanner(this, now / 1000);
    this.uiTimer += dt;
    if (this.uiTimer > 0.1) { this.uiTimer = 0; UI.update(this); }
    this.adaptQuality(rawFrameMs);
  }

  startLoop() {
    requestAnimationFrame(t => this.loop(t));
  }

  // 自适应渲染分辨率：2K 全屏等高分场景下 iGPU 填充/合成吃紧时，逐级降低画布后备分辨率保住帧率；
  // 帧间隔持续回落到刷新周期附近后再逐级升回原始分辨率。仅在明显掉帧时介入，轻度场景不受影响。
  adaptQuality(frameMs) {
    if (this.state !== 'playing' || frameMs <= 0 || frameMs > 120) { this._rsAcc = 0; this._rsN = 0; return; }
    this._rsAcc += frameMs; this._rsN++;
    if (this._rsAcc < 1000) return;
    const fps = 1000 / (this._rsAcc / this._rsN);
    this._rsAcc = 0; this._rsN = 0;
    const hz = this.perf.screenHz;
    // 高刷屏（120/144Hz 等）按刷新率比例设阈值：原 0.58 阈值（144Hz 下 <83.5）在 144Hz 掉到 ~90 帧时永不触发
    const hiHz = hz >= 100;
    const lowFps = hz ? hz * (hiHz ? 0.86 : 0.72) : 50;
    const okFps = hz ? hz * (hiHz ? 0.96 : 0.88) : 58;
    if (fps < lowFps) {
      this._rsGood = 0;
      if (++this._rsBad >= 2 && this.renderScale > 0.6) {
        this._rsBad = 0;
        // 记录本次未达标的上限分辨率，防止在两档之间来回震荡
        this._rsCap = Math.min(this._rsCap || 1, this.renderScale);
        this.renderScale = Math.max(0.6, Math.round(this.renderScale * 0.92 * 100) / 100);
        this.resize();
      }
    } else if (fps >= okFps) {
      this._rsBad = 0;
      const cap = Math.min(1, (this._rsCap || 1) * 0.94);
      if (++this._rsGood >= 6 && this.renderScale < cap) {
        this._rsGood = 0;
        this.renderScale = Math.min(cap, Math.round((this.renderScale * 1.05 + 0.01) * 100) / 100);
        this.resize();
      }
    } else {
      this._rsBad = 0; this._rsGood = 0;
    }
  }

  resize() {
    const stage = document.getElementById('stage');
    const aw = stage.clientWidth, ah = stage.clientHeight;
    if (!aw || !ah) return;
    const scale = Math.min(aw / VIEW_W, ah / VIEW_H);
    const cw = Math.floor(VIEW_W * scale), ch = Math.floor(VIEW_H * scale);
    const dpr = Math.min(1.5, window.devicePixelRatio || 1) * this.renderScale;
    const key = cw + 'x' + ch + '@' + dpr;
    if (this._sizeKey === key) return;
    this._sizeKey = key;
    this.canvas.style.width = cw + 'px';
    this.canvas.style.height = ch + 'px';
    this.canvas.width = Math.round(cw * dpr);
    this.canvas.height = Math.round(ch * dpr);
    this.viewScale = cw / VIEW_W;
    this.dpr = dpr;
    this.renderer.rebuildStatic(this);
    this._needsRender = 2;
  }

  // ==================== 输入 ====================
  bindInput() {
    window.addEventListener('keydown', e => {
      // 在设置页的输入框 / 文本框中键入时不触发游戏快捷键（Esc 除外）
      const tag = e.target && e.target.tagName;
      if ((tag === 'INPUT' || tag === 'TEXTAREA') && e.key !== 'Escape') return;
      const k = e.key.toLowerCase();
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys[k] = true;
      this.onKey(k, e);
    });
    window.addEventListener('keyup', e => { this.keys[e.key.toLowerCase()] = false; });
    window.addEventListener('beforeunload', () => this.onPageLeave());
    window.addEventListener('pagehide', () => this.onPageLeave());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'playing' || this.state === 'paused') this.saveRun(true);
        // 外部脚本接管期间不因切到后台而自动暂停，方便用户边看终端边看游戏
        if (this.state === 'playing' && !(window.gameAPI && window.gameAPI.preventAutoPause)) this.togglePause();
      }
    });
    window.addEventListener('blur', () => {
      if (window.gameAPI && window.gameAPI.preventAutoPause) return;
      this.keys = {}; this.mouse.down = false;
      if (this.state === 'playing') {
        this.saveRun(true);
        this.togglePause();
      }
    });
    const c = this.canvas;
    c.addEventListener('mousemove', e => this.updateMouse(e));
    c.addEventListener('mousedown', e => {
      e.preventDefault();
      this.updateMouse(e);
      if (e.button === 0) this.onLeftClick();
      else if (e.button === 2) this.onRightClick();
    });
    window.addEventListener('mouseup', e => { if (e.button === 0) this.mouse.down = false; });
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('mouseleave', () => { this.mouse.inside = false; });
    c.addEventListener('mouseenter', () => { this.mouse.inside = true; });
  }

  updateMouse(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouse.x = (e.clientX - r.left) * VIEW_W / r.width;
    this.mouse.y = (e.clientY - r.top) * VIEW_H / r.height;
    this.mouse.inside = true;
  }

  consume(action) {
    const had = this.pressed.has(action);
    this.pressed.delete(action);
    return had;
  }

  onKey(k, e = {}) {
    if (this.state === 'menu') { if (k === 'escape') UI.closeSub(this); return; }
    // 子页面（玩法说明 / 建筑属性设置）打开时，Esc 返回上一页而不是直接继续游戏
    if (this.state === 'paused') {
      if (k === 'escape' && UI.isSubScreen()) UI.closeSub(this);
      else if (k === 'p' || k === 'escape') this.togglePause();
      return;
    }
    if (this.state !== 'playing') return;
    if (k === ' ' || k === 'shift') this.pressed.add('dash');
    else if (k === 'e') this.pressed.add('nova');
    else if (k === 'q') this.toggleAutoFire();
    else if (k === 'p') this.togglePause();
    else if (k === 'escape') {
      if (this.buildType) this.setBuildType(null);
      else if (this.selected) this.select(null);
      else this.togglePause();
    } else if (k === 'f') this.toggleSpeed();
    else if (k === 'n' || k === 'enter') this.callNextWave();
    else if (k === 'h') this.upgradeHero();
    else if (k === 'r') this.repairCore();
    else if (k === 'u') this.upgradeSelected();
    else if (k === 'x' || k === 'delete' || k === 'backspace') this.sellSelected();
    else {
      // 建造热键：默认 1-9、0 后接 Z C V B，可在「建筑属性 → 启用与快捷键」自定义；仅对本关已启用的建筑生效
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const enabled = this.level.towers.filter(t => TowerTuning.isEnabled(t));
      const map = computeBuildKeys(enabled, TowerTuning.hotkeys, this.level.towers);
      const type = Object.keys(map).find(t => map[t] === k);
      if (type) this.setBuildType(this.buildType === type ? null : type);
    }
  }

  onLeftClick() {
    if (this.state !== 'playing') return;
    const gx = tileOf(this.mouse.x), gy = tileOf(this.mouse.y);
    if (this.buildType) {
      const ok = this.placeTower(gx, gy);
      if (ok && !this.keys['shift']) this.setBuildType(null);
      return;
    }
    const hit = this.towerAt(gx, gy);
    const sel = this.selected;
    // 已选中的手动建筑：射程内的左键 = 指定落点（点到其它建筑时仍然只是选中该建筑）
    if (sel && !sel.dead && sel.def.manual && !hit && sel.inRangePt(this.mouse.x, this.mouse.y)) {
      if (this.fireExecute(sel, this.mouse.x, this.mouse.y)) this.select(null); // 发射后取消选中，恢复普通点击
      return;
    }
    this.select(hit);
    this.mouse.down = true;
  }

  // 处决者：对 (x, y) 处的手动打击。落点范围内的普通敌人直接秒杀，精英 / 泰坦承受最大生命百分比的真实伤害；
  // 打空不消耗冷却
  fireExecute(t, x, y) {
    if (this.state !== 'playing' || t.dead || !t.def.manual) return false;
    if (t.cooldown > 0) { UI.toast(`处决者充能中 · 还需 ${Math.ceil(t.cooldown)} 秒`, 'info'); return false; }
    if (!t.inRangePt(x, y)) { UI.toast('目标超出处决者射程', 'error'); SFX.play('error'); return false; }
    const s = t.stats, R = s.blast;
    const cands = this.queryEnemiesRadius(x, y, R + 30);
    let hits = 0;
    for (let i = 0; i < cands.length; i++) {
      const e = cands[i];
      if (e.dead || dist(x, y, e.x, e.y) > R + e.r) continue;
      hits++;
      if (e.canExecute) this.addFloat(e.x, e.y - e.r - 6, '处决', t.def.color, 14);
      else this.addFloat(e.x, e.y - e.r - 6, `-${fmtTuning(pctFor(e, { normal: 0, ...s.exec }), 'pct')}`, t.def.color, 13);
      e.execute(this, s.exec);
    }
    if (!hits) {
      this.addFloat(x, y - 12, '落空', COLORS.dim, 12);
      this.rings.push({ x, y, r0: R, r1: 4, t: 0, dur: 0.25, color: COLORS.dim, width: 1 });
      return false;
    }
    t.cooldown = s.cd;
    t.angle = Math.atan2(y - t.cy, x - t.cx);
    t.recoil = 1;
    this.beams.push({ x1: t.cx + Math.cos(t.angle) * 16, y1: t.cy + Math.sin(t.angle) * 16, x2: x, y2: y, t: 0, dur: 0.22, color: t.def.color, w: 6 });
    this.rings.push({ x, y, r0: 4, r1: R + 10, t: 0, dur: 0.3, color: t.def.color, width: 3 });
    this.rings.push({ x, y, r0: 2, r1: R * 0.6, t: 0, dur: 0.2, color: COLORS.white, width: 2 });
    this.spawnBurst(x, y, t.def.color, 12, 240, 0.4, 2.6);
    this.shake(4);
    SFX.play('execute');
    return true;
  }

  onRightClick() {
    if (this.state !== 'playing') return;
    if (this.buildType) { this.setBuildType(null); return; }
    this.pressed.add('nova');
  }

  // ==================== 状态 ====================
  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this.mouse.down = false;
      UI.showScreen('pause', this);
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this.last = performance.now();
      UI.hideOverlay();
    }
  }

  // 游戏倍速档位（界面按钮与快捷键 F 按 ×1 → ×2 → ×5 → ×10 循环；API setSpeed 支持 1~10 任意整数）
  toggleSpeed() {
    const steps = [1, 2, 5, 10];
    const idx = steps.indexOf(this.speed);
    this.speed = idx >= 0 ? steps[(idx + 1) % steps.length] : (this.speed >= 5 ? 10 : this.speed >= 2 ? 5 : 2);
    UI.updateButtons(this);
  }

  // 中途退出/返回：保存当局完整快照并记录无尽波次
  onPageLeave() {
    if (this.state === 'playing' || this.state === 'paused') {
      this.saveRun(true);
      this.saveEndlessProgress();
    }
  }

  // 无尽模式：中途退出也记录已到达的波次
  saveEndlessProgress() {
    if (this.isEndless && this.level && this.waveIdx > 0 && (this.state === 'playing' || this.state === 'paused')) {
      Progress.recordEndless(this.progress, this.waveIdx);
    }
  }

  toMenu() {
    if (this.state === 'playing' || this.state === 'paused') {
      this.saveRun(true);
      this.saveEndlessProgress();
    }
    this.state = 'menu';
    this.mouse.down = false;
    UI.showMenu(this);
    this.resize();
  }

  victory() {
    this.state = 'victory';
    RunSave.clear();
    this.mouse.down = false;
    const ratio = this.coreHp / this.coreMax;
    const stars = ratio >= 0.9 ? 3 : ratio >= 0.5 ? 2 : 1;
    Progress.record(this.progress, this.levelIdx, stars);
    this.stars = stars;
    UI.showScreen('victory', this);
    SFX.play('victory');
  }

  defeat() {
    this.state = 'defeat';
    RunSave.clear();
    this.mouse.down = false;
    if (this.isEndless) {
      const reached = Math.max(1, this.waveIdx);
      this.reachedWave = reached;
      this.newRecord = reached > (this.progress.bestEndless || 0);
      Progress.recordEndless(this.progress, reached);
    }
    this.spawnExplosion(this.coreCX, this.coreCY, 120, COLORS.cyan);
    this.spawnExplosion(this.coreCX, this.coreCY, 80, COLORS.magenta);
    this.shake(14);
    UI.showScreen('defeat', this);
    SFX.play('defeat');
  }
}

window.addEventListener('load', () => {
  window.game = new Game(document.getElementById('game'));
});
