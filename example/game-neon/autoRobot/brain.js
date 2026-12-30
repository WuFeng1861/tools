/**
 * 霓虹堡垒 · 无尽模式智能策略大脑 v4（纯 JS，无 DOM 依赖，支持基因组进化）
 *
 * 相比 v3 的改进：
 *  1. 彻底移除“纯攒钱升英雄 / 纯攒钱买塔导致经济死锁”的硬编码游标队列，改为“基因组驱动的多目标贪心选择”
 *  2. 阵型可进化：多套迷宫墙蓝图（蛇形/双环/核心堡垒/十字走廊等）+ 墙目标数 + 智能补墙 + 各兵种落点评分权重
 *  3. 配比可进化：全部塔种（含脉冲/特斯拉/激光/导弹/裂解/处决/控制/护盾/维修/地表）按实时属性性价比与波次阶段动态打分
 *  4. 严格尊重建筑启用开关与属性修改：自动按 TowerTuning 性价比缩放权重，禁用塔绝不建造
 *  5. 英雄策略可进化：升级花费占能量比例上限（不再攒 23000 破产）、站位半径、残血撤退线、爆破兽拦截、新星时机
 *  6. 兼容旧参数：upgradeSpendRatio、typeMultipliers、heroUpgradeAggressive、enableExecute、callEarlyEnabled、repairThreshold
 */
(function (root) {
  'use strict';

  // ---------------- 预设迷宫墙蓝图（全部保证连通核心，可进化选择/变异） ----------------
  // 0: 经典 38 墙迷宫（v3 原版）
  const BP_CLASSIC = [
    [22, 10], [23, 9], [24, 8], [4, 8], [5, 9], [4, 10], [17, 12], [13, 12],
    [19, 4], [18, 3], [16, 3], [2, 9], [18, 11], [9, 5], [9, 14], [12, 15],
    [18, 9], [14, 5], [15, 4], [17, 3], [13, 6], [12, 6], [11, 6], [10, 5],
    [3, 8], [25, 8], [26, 9], [18, 14], [15, 13], [11, 14], [10, 13], [13, 16],
    [14, 13], [16, 12], [19, 14], [12, 13], [19, 11], [20, 10],
  ];

  // 1: 环形走廊（核心外圈折返通道，拉长行进路线并保护近战火线）
  const BP_RINGS = (() => {
    const out = [];
    // 外圈 r=6 的左右半环（上下留出宽大走廊口）
    for (const [x, y] of [
      [8, 4], [8, 5], [7, 6], [6, 7], [6, 8], [7, 12], [6, 11], [6, 10], [8, 13], [8, 14],
      [20, 4], [20, 5], [21, 6], [22, 7], [22, 8], [21, 12], [22, 11], [22, 10], [20, 13], [20, 14],
      [10, 3], [11, 3], [17, 3], [18, 3], [10, 15], [11, 15], [17, 15], [18, 15],
      [11, 6], [11, 12], [17, 6], [17, 12], [10, 9], [18, 9],
    ]) out.push([x, y]);
    return out;
  })();

  // 2: 四方长蛇阵（四象限折线走廊，适合长程激光与导弹覆盖）
  const BP_SERPENT = (() => {
    const out = [];
    const seg = (x0, y0, dx, dy, n) => { for (let i = 0; i < n; i++) out.push([x0 + dx * i, y0 + dy * i]); };
    seg(5, 3, 0, 1, 4); seg(6, 8, 1, 0, 4);
    seg(23, 3, 0, 1, 4); seg(19, 8, 1, 0, 4);
    seg(5, 11, 0, 1, 4); seg(6, 11, 1, 0, 4);
    seg(23, 11, 0, 1, 4); seg(19, 11, 1, 0, 4);
    // 内圈屏障（与核心保持 >= 3 格，避免怪卡角）
    for (const [x, y] of [[11, 7], [11, 6], [17, 7], [17, 6], [11, 11], [11, 12], [17, 11], [17, 12], [9, 9], [19, 9], [14, 4], [14, 14]]) out.push([x, y]);
    return out;
  })();

  // 3: 核心堡垒外扩型（近核心多层环形防御 + 外线长走廊）
  const BP_FORTRESS = (() => {
    const out = [];
    // 核心 (13..15, 8..10) 外距 2~3 格处的护圈（避开核心四角死角）
    for (const [x, y] of [
      [11, 5], [12, 5], [16, 5], [17, 5], [11, 13], [12, 13], [16, 13], [17, 13],
      [10, 6], [10, 7], [10, 11], [10, 12], [18, 6], [18, 7], [18, 11], [18, 12],
      [9, 3], [10, 2], [19, 3], [18, 2], [9, 15], [10, 16], [19, 15], [18, 16],
      [6, 6], [7, 7], [6, 12], [7, 11], [22, 6], [21, 7], [22, 12], [21, 11],
      [3, 8], [3, 10], [25, 8], [25, 10],
    ]) out.push([x, y]);
    return out;
  })();

  // 4: 两翼长走廊（把四个侧门与上下门导向水平/垂直主通道，两侧集中火力网）
  const BP_WINGS = (() => {
    const out = [];
    for (const [x, y] of [
      [2, 6], [3, 6], [4, 6], [5, 6], [6, 6], [7, 6],
      [2, 12], [3, 12], [4, 12], [5, 12], [6, 12], [7, 12],
      [21, 6], [22, 6], [23, 6], [24, 6], [25, 6], [26, 6],
      [21, 12], [22, 12], [23, 12], [24, 12], [25, 12], [26, 12],
      [8, 2], [8, 3], [8, 4], [11, 16], [11, 17], [11, 15],
      [20, 2], [20, 3], [20, 4], [17, 16], [17, 17], [17, 15],
      [11, 9], [17, 9], [14, 6], [14, 12],
    ]) out.push([x, y]);
    return out;
  })();

  const WALL_PRESETS = [BP_CLASSIC, BP_RINGS, BP_SERPENT, BP_FORTRESS, BP_WINGS];

  const DEFAULT_GENOME = {
    wallPreset: 0,          // 迷宫蓝图索引 0~4
    maxWalls: 26,           // 墙目标数量上限（0 表示不建迷宫墙）
    minPortalPath: 10,      // 任意传送门最小路径长度（防堵死）
    wallBudgetPerTick: 3,   // 每次决策最多建几面墙（防止瞬间抽干经济）
    wallKeepEnergy: 60,     // 建墙时额外保留的能量（用于买攻击塔）

    // 各兵种数量上限（-1 表示不限，由权重与流量自然约束）
    towerCaps: {
      pulse: 18, tesla: 16, missile: 22, laser: 34, rift: 14, execute: 8,
      cryo: 4, emp: 5, graviton: 4, shield: 3, repair: 3,
      lava: 6, mire: 5, spore: 6, bomb: 0, mine: 0,
    },
    // 各兵种基础权重（乘以实时属性性价比比，再受上限与解锁波次约束）
    typeWeights: {
      pulse: 0.8, tesla: 1.0, missile: 1.35, laser: 1.65, rift: 0.85, execute: 0.9,
      cryo: 0.45, emp: 0.42, graviton: 0.32, shield: 0.35, repair: 0.28,
      lava: 0.45, mire: 0.4, spore: 0.45, bomb: 0.35, mine: 0.25,
    },
    // 阶段权重偏移：早期偏重基础塔过渡，中后期偏高科技塔
    earlyPulseBoost: 1.8,   // w<=5 脉冲权重倍数
    midMissileBoost: 1.25,  // 6<=w<=16 导弹权重倍数
    lateLaserBoost: 1.3,    // w>=14 激光权重倍数
    riftMinWave: 8,         // 第几波起允许造裂解（防前期贵而不实）
    laserMinWave: 5,
    missileMinWave: 3,

    // 落点评分参数
    spotCoreDistTarget: 6.5,   // 理想火力圈距核心（格）
    spotCoreDistPenalty: 0.12, // 偏离理想圈距离惩罚权重
    spotPathSafety: 1.0,       // 远离怪行进路线的安全加分倍率
    spotControlSynergy: 0.18,  // 控制塔附近火力协同加分倍率
    spotSpreadPenalty: 0.35,   // 同类塔过度扎堆的惩罚倍率

    // 经济与升级
    upgradePriority: 1.35,     // 升级相对新建的价值倍率
    upgradeSpendRatio: 0.65,   // 兼容参数：升级预算倾向
    maxSaveEnergy: 1600,       // 单次攒钱软上限：超过后立刻花掉（防止攒钱建贵塔导致经济瘫痪）
    upgradeCostExp: 0.46,      // 升级分数对升级费的指数惩罚（越小越愿意升高等级塔）
    buildCostExp: 0.34,        // 建造分数对造价的指数惩罚

    // 英雄
    heroUpgradeAggressive: false,
    heroLevelTarget: 6,        // 游标外主动升英雄的目标等级（6~10）
    heroCostShare: 0.38,       // 英雄升级费不超过当前能量的比例（避免抽干防线）
    heroMinWaveForHighLv: 14,  // 第几波后放开升到 7~10 级
    heroOrbitRadius: 130,      // 平时驻守核心外半径（px）
    heroRetreatHpRatio: 0.3,   // 低于该血量比例撤向核心旁
    novaMinEnemies: 3,         // 周围多少敌人释放新星

    // 核心维修
    repairThreshold: 0.62,
    repairReserveEnergy: 110,  // 非危急修复时保留的建塔能量

    // 功能开关（兼容旧接口）
    enableExecute: true,
    executeMinNormals: 5,
    callEarlyEnabled: true,
    callEarlyMinTowers: 3,
  };

  // 合并用户参数：支持嵌套对象浅合并，兼容 v3 的 typeMultipliers
  function normalizeGenome(userCfg = {}) {
    const cfg = Object.assign({}, DEFAULT_GENOME, userCfg);
    cfg.towerCaps = Object.assign({}, DEFAULT_GENOME.towerCaps, userCfg.towerCaps || {});
    cfg.typeWeights = Object.assign({}, DEFAULT_GENOME.typeWeights, userCfg.typeWeights || {});
    // 兼容 v3 typeMultipliers 映射到 typeWeights
    if (userCfg.typeMultipliers) {
      for (const [k, v] of Object.entries(userCfg.typeMultipliers)) {
        cfg.typeWeights[k] = (DEFAULT_GENOME.typeWeights[k] || 1) * v;
      }
    }
    cfg.wallPreset = Math.max(0, Math.min(WALL_PRESETS.length - 1, Math.floor(Number(cfg.wallPreset) || 0)));
    return cfg;
  }

  function createBrain(env, userCfg = {}) {
    const cfg = normalizeGenome(userCfg);
    const COLS = 29, ROWS = 19;
    const CORE = { x: 13, y: 8, w: 3, h: 3 };
    const CX = 14, CY = 9;
    const N = COLS * ROWS;
    const isClassic = cfg.wallPreset === 0 && cfg.maxWalls === DEFAULT_GENOME.maxWalls
      && !userCfg.genome;

    // ---------------- 流场与路径 ----------------
    function computeFlow(blocked) {
      const dist = new Int16Array(N).fill(-1);
      const q = new Int32Array(N);
      let head = 0, tail = 0;
      for (let y = CORE.y; y < CORE.y + CORE.h; y++) {
        for (let x = CORE.x; x < CORE.x + CORE.w; x++) {
          const i = y * COLS + x;
          dist[i] = 0; q[tail++] = i;
        }
      }
      while (head < tail) {
        const i = q[head++];
        const x = i % COLS, y = (i / COLS) | 0, nd = dist[i] + 1;
        if (x > 0 && dist[i - 1] < 0 && !blocked[i - 1]) { dist[i - 1] = nd; q[tail++] = i - 1; }
        if (x < COLS - 1 && dist[i + 1] < 0 && !blocked[i + 1]) { dist[i + 1] = nd; q[tail++] = i + 1; }
        if (y > 0 && dist[i - COLS] < 0 && !blocked[i - COLS]) { dist[i - COLS] = nd; q[tail++] = i - COLS; }
        if (y < ROWS - 1 && dist[i + COLS] < 0 && !blocked[i + COLS]) { dist[i + COLS] = nd; q[tail++] = i + COLS; }
      }
      return dist;
    }

    // 每个格子到最近路径格子的欧氏距离（px）：列/行两次一维平方距离变换，O(ROWS*COLS*(ROWS+COLS)) 且无 sqrt
    // 评分里只用它与固定阈值比较（<52 / >=82 / >100 / <90 px），全局最近路径格与“窗口内最近”在这些阈值上判定等价
    function buildPathNear(pathSet) {
      const INF = 1e9;
      const colMin = new Float64Array(N).fill(INF);
      for (let x = 0; x < COLS; x++) {
        let has = false;
        for (let y = 0; y < ROWS; y++) if (pathSet[y * COLS + x]) { has = true; break; }
        if (!has) continue;
        for (let y = 0; y < ROWS; y++) {
          let best = INF;
          for (let yy = 0; yy < ROWS; yy++) {
            if (pathSet[yy * COLS + x]) {
              const d = (y - yy) * (y - yy);
              if (d < best) best = d;
            }
          }
          colMin[y * COLS + x] = best;
        }
      }
      const out = new Float64Array(N);
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          let best = INF;
          for (let xx = 0; xx < COLS; xx++) {
            const c = colMin[y * COLS + xx];
            if (c >= INF) continue;
            const d = c + (x - xx) * (x - xx);
            if (d < best) best = d;
          }
          out[y * COLS + x] = best >= INF ? 999 : Math.sqrt(best) * 40;
        }
      }
      return out;
    }

    function tracePaths(dist, portals) {
      const traffic = new Float32Array(N);
      const portalDists = [];
      const pathSet = new Uint8Array(N);
      for (const p of portals) {
        const d0 = dist[p.gy * COLS + p.gx];
        portalDists.push(d0);
        let x = p.gx, y = p.gy, ok = d0 >= 0, steps = 0;
        while (ok && steps++ < 400) {
          const d = dist[y * COLS + x];
          if (d < 0) { ok = false; break; }
          pathSet[y * COLS + x] = 1;
          const w = d <= 2 ? 0.5 : d <= 5 ? 1.4 : 1.15;
          traffic[y * COLS + x] += w;
          if (d <= 1) break;
          let nx = -1, ny = -1;
          if (x > 0 && dist[y * COLS + x - 1] === d - 1) { nx = x - 1; ny = y; }
          else if (x < COLS - 1 && dist[y * COLS + x + 1] === d - 1) { nx = x + 1; ny = y; }
          else if (y > 0 && dist[(y - 1) * COLS + x] === d - 1) { nx = x; ny = y - 1; }
          else if (y < ROWS - 1 && dist[(y + 1) * COLS + x] === d - 1) { nx = x; ny = y + 1; }
          if (nx < 0) break;
          x = nx; y = ny;
        }
      }
      const near = buildPathNear(pathSet);
      return { traffic, portalDists, pathSet, pathNear: near };
    }

    function trafficAround(traffic, px, py, rangePx) {
      const rT = rangePx / 40;
      const cx = (px - 20) / 40, cy = (py - 20) / 40;
      const x0 = Math.max(0, Math.floor(cx - rT)), x1 = Math.min(COLS - 1, Math.ceil(cx + rT));
      const y0 = Math.max(0, Math.floor(cy - rT)), y1 = Math.min(ROWS - 1, Math.ceil(cy + rT));
      let sum = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x - cx, dy = y - cy;
          if (dx * dx + dy * dy <= rT * rT) sum += traffic[y * COLS + x];
        }
      }
      return sum;
    }

    // 圆盘偏移表（只依赖 rangePx），避免每个格子都做一遍 bounding box + 圆判定
    const _covOffsetsCache = new Map();
    function covOffsets(rangePx) {
      let offs = _covOffsetsCache.get(rangePx);
      if (offs) return offs;
      const rT = rangePx / 40, rT2 = rT * rT;
      const R = Math.ceil(rT);
      offs = [];
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (dx * dx + dy * dy <= rT2) offs.push([dx, dy, dy * COLS + dx]);
        }
      }
      _covOffsetsCache.set(rangePx, offs);
      return offs;
    }

    // 每个格子作为塔位（格中心）时、给定射程覆盖的路径流量；同 info 内按射程缓存，供落点评分与升级评分共用
    function coverageField(info, rangePx) {
      let cache = info._covCache;
      if (!cache) cache = info._covCache = new Map();
      let arr = cache.get(rangePx);
      if (arr) return arr;
      arr = new Float64Array(N);
      const traffic = info.traffic;
      const offs = covOffsets(rangePx);
      for (let gy = 0; gy < ROWS; gy++) {
        for (let gx = 0; gx < COLS; gx++) {
          let sum = 0;
          for (let k = 0; k < offs.length; k++) {
            const o = offs[k];
            const x = gx + o[0], y = gy + o[1];
            if (x >= 0 && x < COLS && y >= 0 && y < ROWS) sum += traffic[o[2] + gy * COLS + gx];
          }
          arr[gy * COLS + gx] = sum;
        }
      }
      cache.set(rangePx, arr);
      return arr;
    }

    function trafficAroundCached(info, px, py, rangePx) {
      const gx = Math.round((px - 20) / 40), gy = Math.round((py - 20) / 40);
      if (gx >= 0 && gy >= 0 && gx < COLS && gy < ROWS && gx * 40 + 20 === px && gy * 40 + 20 === py) {
        return coverageField(info, rangePx)[gy * COLS + gx];
      }
      let memo = info._covMemo;
      if (!memo) memo = info._covMemo = new Map();
      const key = px + ',' + py + ',' + rangePx;
      let v = memo.get(key);
      if (v === undefined) { v = trafficAround(info.traffic, px, py, rangePx); memo.set(key, v); }
      return v;
    }

    // 路径流量网格（用于建造判定共用）
    function computeInfo(g, portals) {
      const flow = computeFlow(g.blocked);
      return Object.assign({ flow }, tracePaths(flow, portals));
    }

    function computeTrafficFull(g, portals) {
      return computeInfo(g, portals);
    }

    // ---------------- 迷宫墙 ----------------
    function buildMazeOrder(g, portals) {
      return WALL_PRESETS[cfg.wallPreset];
    }

    // 流场缓存：tick 内以 tickId 失效，避免每次候选都全图重算基准流场
    let _flowCacheBlocked = null, _flowCacheResult = null;
    function cachedBeforeFlow(g) {
      if (_flowCacheResult && _flowCacheBlocked.length === g.blocked.length) {
        let same = true;
        for (let i = 0; i < N; i++) if (_flowCacheBlocked[i] !== g.blocked[i]) { same = false; break; }
        if (same) return _flowCacheResult;
      }
      _flowCacheBlocked = Uint8Array.from(g.blocked);
      _flowCacheResult = computeFlow(g.blocked);
      return _flowCacheResult;
    }

    // 放置合法性：模拟 game.validatePlace（不堵死核心、不困死英雄/怪、避开禁建格与已有建筑）
    // 性能优化：BFS 仅在邻域检查中判断连通（不制造孤岛只需局部 BFS 或检查传送门与英雄连通）
    function canBuildAt(g, s, gx, gy, def, towers) {
      if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return false;
      const i = gy * COLS + gx;
      if (g.noBuild[i]) return false;
      if (towers && towers.some(t => t.gx === gx && t.gy === gy)) return false;
      if (def && (def.trap || def.field)) return !g.occupied[i] && !g.blocked[i];
      if (g.occupied[i] || g.blocked[i]) return false;
      if (env.buildBlacklist && env.buildBlacklist.get(gx + ',' + gy) > (s.time || 0)) return false;
      if (s.hero && s.hero.alive && Math.floor(s.hero.x / 40) === gx && Math.floor(s.hero.y / 40) === gy) return false;
      if (s._enemyTiles && s._enemyTiles.has(gx + ',' + gy)) return false;

      // 局部快速检查：被围的 3 格以上角落拒绝，避免卡怪
      let bxCnt = 0;
      if (gx > 0 && g.blocked[i - 1]) bxCnt++;
      if (gx < COLS - 1 && g.blocked[i + 1]) bxCnt++;
      if (gy > 0 && g.blocked[i - COLS]) bxCnt++;
      if (gy < ROWS - 1 && g.blocked[i + COLS]) bxCnt++;
      if (bxCnt >= 3) return false;

      // 非墙单体塔只占 1 格：不可能切断开放网格连通性，也不需要重算最小路径长度，零 BFS 开销！
      // 真正的合法性由游戏 placeTower / api.canPlace（内部已调用 game.validatePlace）兜底
      if (def && def !== TOWERS_REF.wall && !(s._isWallType)) return true;

      const before = cachedBeforeFlow(g);
      if (before[i] < 0) return false; // 该格本来就不可达（墙内），不可能放置
      g.blocked[i] = 1;
      const d = computeFlow(g.blocked);
      g.blocked[i] = 0;
      for (const p of (s.portals || [])) if (d[p.gy * COLS + p.gx] < cfg.minPortalPath) return false;
      if (s.hero && s.hero.alive) {
        const hgx = Math.floor(s.hero.x / 40), hgy = Math.floor(s.hero.y / 40);
        if (hgx >= 0 && hgy >= 0 && hgx < COLS && hgy < ROWS && d[hgy * COLS + hgx] < 0) return false;
      }
      // 仅对周围 2 格内的空格检查不被封成孤岛（全图孤岛成本极高且无必要，怪物都有 push/流场）
      for (let yy = Math.max(0, gy - 2); yy <= Math.min(ROWS - 1, gy + 2); yy++) {
        for (let xx = Math.max(0, gx - 2); xx <= Math.min(COLS - 1, gx + 2); xx++) {
          const k = yy * COLS + xx;
          if (k !== i && !g.blocked[k] && before[k] >= 0 && d[k] < 0) return false;
        }
      }
      return true;
    }

    // ---------------- 属性自适应性价比 ----------------
    function towerEfficiency(type) {
      const T = env.getTowerDefs()[type];
      if (!T) return { score: 0, dps: 0, control: 0 };
      const cost = Math.max(1, T.cost);
      let dps = 0, control = 0, special = 0;
      if (T.dmg && T.rate) {
        dps = T.dmg * T.rate;
        if (type === 'pulse') dps *= 0.78;
      }
      if (type === 'tesla') {
        const chain = Math.min(4, Math.max(1, T.chain || 3));
        let m = 1, mul = 0;
        for (let i = 0; i < chain; i++) { mul += m; m *= 0.7; }
        dps = T.dmg * T.rate * mul * 0.88;
      } else if (type === 'missile') {
        dps = T.dmg * T.rate * (1.6 + Math.min(0.6, (T.splash || 60) / 160));
      } else if (type === 'laser') {
        dps = T.dmg * 1.45; // 无视护甲 + 递增最高 2.2x
      } else if (T.pct) {
        const pctDmg = T.pct.normal * 950 + T.pct.elite * 420;
        dps = pctDmg * T.rate;
        special += 16;
      }
      if (T.field) {
        // 地面区域：秒伤 = 持续伤害 + 灼烧/中毒残留折算
        const dot = (T.burnDps || 0) * (1 + (T.burnDur || 0) * 0.45) + (T.poisonDps || 0) * (1 + (T.poisonDur || 0) * 0.45) + (T.corrodeDmg || 0) * 1.6;
        dps = dot * 1.6; // 踩踏时间约 1.6s 等效放大
        control += (T.slow || 0) * 85;
      } else if (type === 'cryo') {
        control += (T.slow || 0) * 125;
      }
      if (T.trap) {
        // 炸弹/地雷按单次总伤折算到循环成本
        const blastVal = Math.min(T.dmg || 0, 5000) * 0.06;
        dps = blastVal / Math.max(2, (T.fuse || T.arm || 5) * 0.35);
      }
      if (T.stun && T.rate) {
        control += Math.min(1, T.stun * T.rate * 1.3) * 105;
        dps += (T.dmg || 0) * T.rate * 0.6;
      }
      if (T.pull && T.rate) {
        control += Math.min(0.9, T.pull / 220) * 55;
        dps += (T.dmg || 0) * T.rate * 0.5;
      }
      if (T.shield) special += (T.shield * 0.35 + (T.regen || 1) * 6) / 1.6;
      if (T.heal && type === 'repair') special += T.heal * 6 + (T.heroHeal || 0) * 5;
      if (T.manual) special += 28 + (T.exec ? T.exec.elite * 40 : 0);

      const eff = (dps + control * 0.5 + special * 1.1) / (cost * 0.05);
      return { score: eff, dps, control };
    }

    // ---------------- 落点打分 ----------------
    function minDistToPath(info, gx, gy, rad = 3) {
      if (info.pathNear) return info.pathNear[gy * COLS + gx];
      let m = 999;
      for (let yy = Math.max(0, gy - rad); yy <= Math.min(ROWS - 1, gy + rad); yy++) {
        for (let xx = Math.max(0, gx - rad); xx <= Math.min(COLS - 1, gx + rad); xx++) {
          if (info.pathSet[yy * COLS + xx]) {
            const d = Math.hypot(xx - gx, yy - gy) * 40;
            if (d < m) m = d;
          }
        }
      }
      return m;
    }

    function scoreSpot(type, def, s, g, info, gx, gy, aux) {
      const i = gy * COLS + gx;
      const px = gx * 40 + 20, py = gy * 40 + 20;
      const dCore = Math.hypot(gx - CX, gy - CY);
      const range = aux.range;
      const isGround = aux.isGround;
      if (isGround) {
        if (!info.pathSet[i] || dCore < 2.6) return -1;
        return info.traffic[i] * 5;
      }
      if (type === 'shield') {
        const dcPx = Math.hypot(px - (CORE.x * 40 + 60), py - (CORE.y * 40 + 60));
        if (dcPx > range + 45) return -1;
        return 60 - Math.abs(dcPx - range * 0.62) * 0.06;
      }
      if (type === 'repair') {
        return 32 - dCore * 2.2;
      }
      const cov = aux.cov[i];
      if (cov < 1.0) return -1;
      let q = cov;
      if (type === 'missile') {
        q *= dCore >= 3.5 && dCore <= 14 ? 1.2 : 0.92;
      }
      if (type === 'laser' || type === 'missile' || type === 'pulse' || type === 'tesla' || type === 'rift' || type === 'execute') {
        const pd = minDistToPath(info, gx, gy, 3);
        if (pd >= 82) q *= 1 + 0.4 * cfg.spotPathSafety;
        else if (pd < 52) q *= 1 - 0.35 * cfg.spotPathSafety;
        if (dCore < 2.4) q *= 0.6;
        // 理想火力圈距离修正（可调参数：越正越优）
        const dev = Math.abs(dCore - cfg.spotCoreDistTarget);
        q *= Math.max(0.35, 1 - dev * cfg.spotCoreDistPenalty);
      } else if (type === 'cryo' || type === 'mire') {
        q *= dCore >= 3 && dCore <= 11 ? 1.25 : 0.8;
        const pd = minDistToPath(info, gx, gy, 2);
        if (pd > 100) q *= 0.75; // 控制塔要尽量贴着路径边缘
      } else if (type === 'emp' || type === 'graviton') {
        if (dCore < 2.5) q *= 0.6;
        const pd = minDistToPath(info, gx, gy, 3);
        if (pd < 90) q *= 1.25;
      }
      // 控制协同加成
      if (aux.ctrlNear) {
        const ctrlNear = aux.ctrlNear[i];
        if (ctrlNear) q *= 1 + Math.min(0.6, ctrlNear * cfg.spotControlSynergy);
      }
      // 同类扎堆惩罚
      const sameNear = aux.sameNear ? aux.sameNear[i] : 0;
      if (sameNear) q *= 1 / (1 + sameNear * cfg.spotSpreadPenalty * 0.6);
      return q;
    }

    function findBestSpot(type, def, s, g, info) {
      const isGround = !!def.field || !!def.trap;
      const range = (def.range || 100) * (env.getTier().range[0] || 1);
      const aux = { isGround, range, cov: null, ctrlNear: null, sameNear: null };
      if (!isGround && type !== 'shield' && type !== 'repair') {
        aux.cov = coverageField(info, range);
        // 预计算每个格子周围的同类塔数量（<2.5 格）与控制塔数量（命中范围），避免 551 个候选格各自扫描全部塔
        const same = new Int16Array(N);
        for (const t of s.towers) {
          if (t.type !== type) continue;
          const y0 = Math.max(0, t.gy - 3), y1 = Math.min(ROWS - 1, t.gy + 3);
          const x0 = Math.max(0, t.gx - 3), x1 = Math.min(COLS - 1, t.gx + 3);
          for (let yy = y0; yy <= y1; yy++) {
            for (let xx = x0; xx <= x1; xx++) {
              if (Math.hypot(t.gx - xx, t.gy - yy) < 2.5) same[yy * COLS + xx]++;
            }
          }
        }
        aux.sameNear = same;
        if (type === 'laser' || type === 'missile' || type === 'pulse' || type === 'tesla') {
          const ctrl = new Int16Array(N);
          const lim = range * 0.95, rr = lim / 40;
          for (const t of s.towers) {
            if (t.type !== 'cryo' && t.type !== 'emp') continue;
            const y0 = Math.max(0, Math.floor(t.gy - rr)), y1 = Math.min(ROWS - 1, Math.ceil(t.gy + rr));
            const x0 = Math.max(0, Math.floor(t.gx - rr)), x1 = Math.min(COLS - 1, Math.ceil(t.gx + rr));
            for (let yy = y0; yy <= y1; yy++) {
              for (let xx = x0; xx <= x1; xx++) {
                if (Math.hypot(t.gx - xx, t.gy - yy) * 40 <= lim) ctrl[yy * COLS + xx]++;
              }
            }
          }
          aux.ctrlNear = ctrl;
        }
      }
      const scored = [];
      for (let gy = 1; gy < ROWS - 1; gy++) {
        for (let gx = 1; gx < COLS - 1; gx++) {
          const i = gy * COLS + gx;
          if (g.noBuild[i]) continue;
          if (!isGround && (g.blocked[i] || g.occupied[i])) continue;
          if (isGround && (g.occupied[i] || g.blocked[i])) continue;
          const q = scoreSpot(type, def, s, g, info, gx, gy, aux);
          if (q > 0) scored.push({ gx, gy, q });
        }
      }
      scored.sort((a, b) => b.q - a.q);
      for (let k = 0; k < Math.min(12, scored.length); k++) {
        const c = scored[k];
        if (env.buildBlacklist && env.buildBlacklist.get(c.gx + ',' + c.gy) > (s.time || 0)) continue;
        if (canBuildAt(g, s, c.gx, c.gy, def, s.towers)) return { gx: c.gx, gy: c.gy, quality: c.q };
      }
      return null;
    }

    function findWallSpot(s, g, info, towers) {
      const maze = buildMazeOrder(g, s.portals);
      let tested = 0;
      for (const [gx, gy] of maze) {
        const i = gy * COLS + gx;
        if (g.occupied[i] || g.blocked[i]) continue;
        if (Math.abs(gx - CX) <= 2 && Math.abs(gy - CY) <= 2) continue;
        if (++tested > 26) break;
        if (env.buildBlacklist && env.buildBlacklist.get(gx + ',' + gy) > (s.time || 0)) continue;
        // 远离被爆破兽反复炸毁记录点（用实时墙存活：若离现有建筑密集核心区太远则不优先）
        if (canBuildAt(g, s, gx, gy, TOWERS_REF.wall, towers)) return { gx, gy };
      }
      return null;
    }
    let TOWERS_REF = {};

    // ---------------- 升级评分 ----------------
    function scoreUpgrade(t, def, TIER, eff, info) {
      const cost = t.upgradeCost;
      const maxL = t.maxLvl || (def.maxLvl || 5);
      if (t.lvl >= maxL || cost === null || cost === undefined) return 0;
      if (def.field || def.trap || typeIsWall(def, t.type)) return 0;
      const px = t.x !== undefined ? t.x : t.gx * 40 + 20;
      const py = t.y !== undefined ? t.y : t.gy * 40 + 20;
      const range = t.range || def.range || 120;
      const cov = t.type === 'shield' || t.type === 'repair' ? 12 : trafficAroundCached(info, px, py, range);
      if (cov < 0.5 && t.type !== 'repair') return 0;
      const statGain = (TIER.stat[t.lvl] || 2.5) / (TIER.stat[t.lvl - 1] || 1);
      const rateGain = (TIER.rate[t.lvl] || 1.2) / (TIER.rate[t.lvl - 1] || 1);
      const valMul = def.pct ? (1 + 0.4 / t.lvl) : def.manual ? (1 + 0.2 / t.lvl) * Math.sqrt(rateGain) : Math.sqrt(statGain * rateGain);
      const covF = t.type === 'repair' ? 0.8 : Math.min(1.8, cov / 16);
      const upMul = (cfg.upgradeTypeMultipliers && cfg.upgradeTypeMultipliers[t.type]) || 1;
      const value = eff.score * valMul * covF * upMul;
      return (value * 45) / Math.pow(Math.max(10, cost), cfg.upgradeCostExp) * 10;
    }

    function typeIsWall(def, type) { return type === 'wall' || (def && def.cat === 'defense' && type === 'wall'); }

    // ---------------- 处决者 ----------------
    function planExecute(s, towers, enemies) {
      const acts = [];
      const enabledNow = env.getEnabledTypes ? env.getEnabledTypes() : null;
      if (!cfg.enableExecute || (enabledNow && !enabledNow.has('execute')) || !enemies.length) return acts;
      const ready = towers.filter(t => t.type === 'execute' && (t.ready || t.cooldown <= 0));
      for (const t of ready) {
        const blast = 46 * (1 + 0.08 * (t.lvl - 1)) + 16;
        const cands = [], buckets = new Map();
        for (const e of enemies) {
          if (e.elite || e.type === 'boss' || e.type === 'demolisher') cands.push(e);
          const k = (e.x >> 5) + ',' + (e.y >> 5);
          let b = buckets.get(k);
          if (!b) { b = { x: 0, y: 0, n: 0 }; buckets.set(k, b); }
          b.x += e.x; b.y += e.y; b.n++;
        }
        for (const b of buckets.values()) if (b.n >= 3) cands.push({ x: b.x / b.n, y: b.y / b.n });
        let best = null, bossesMaxHp = 0, elitesMaxHp = 0;
        for (const e of enemies) {
          if (e.type === 'boss') bossesMaxHp = Math.max(bossesMaxHp, e.maxHp);
          if (e.elite) elitesMaxHp = Math.max(elitesMaxHp, e.maxHp);
        }
        for (const c of cands.slice(0, 80)) {
          if (Math.hypot(c.x - t.x, c.y - t.y) > t.range) continue;
          let normals = 0, elites = 0, bosses = 0, demo = 0;
          for (const e of enemies) {
            if (Math.hypot(e.x - c.x, e.y - c.y) > blast) continue;
            if (e.type === 'boss') bosses++; else if (e.elite) elites++; else { normals++; if (e.type === 'demolisher') demo++; }
          }
          const worth = bosses >= 1 || elites >= 1 || demo >= 1 || normals >= cfg.executeMinNormals;
          if (!worth) continue;
          const sc = normals * 10 + demo * 35 + elites * 70 + bosses * 220;
          if (!best || sc > best.sc) best = { x: c.x, y: c.y, sc };
        }
        if (best) acts.push({ action: 'fireExecute', gx: t.gx, gy: t.gy, x: Math.round(best.x), y: Math.round(best.y) });
      }
      return acts;
    }

    // ---------------- 主决策入口 ----------------
    function tick(snap, extra = {}) {
      const s = Object.assign({}, snap);
      const seenTower = new Set();
      const towers = (extra.towers || s.towers || []).filter(t => {
        const k = t.gx + ',' + t.gy;
        if (seenTower.has(k)) return false;
        seenTower.add(k); return true;
      }).map(t => Object.assign({}, t));
      const enemies = extra.enemies || [];
      s.towers = towers;
      const TOWERS = env.getTowerDefs();
      TOWERS_REF = TOWERS;
      const TIER = env.getTier();
      const enabled = env.getEnabledTypes ? env.getEnabledTypes() : new Set(Object.keys(TOWERS).filter(t => TOWERS[t]));

      if (s.state !== 'playing') return { actions: [], notes: [] };

      const actions = [];
      const notes = [];
      const builtCoords = new Set(), upgradedCoords = new Set();
      const g = env.getGrid();
      _flowCacheResult = null; // 每个 tick 开始时强制刷新缓存的流场
      if (env.syncOccupiedFromTowers) env.syncOccupiedFromTowers(g, towers);
      else {
        // 精确重建 occupied：非地表建筑占用格子
        g.occupied.fill(0);
        for (const t of towers) {
          const td = TOWERS[t.type];
          if (!td || (!td.field && !td.trap)) g.occupied[t.gy * COLS + t.gx] = 1;
        }
      }
      s._enemyTiles = new Set();
      for (const e of enemies) s._enemyTiles.add(Math.floor(e.x / 40) + ',' + Math.floor(e.y / 40));

      const w = s.wave.idx + (s.wave.state === 'prep' ? 1 : 0);
      const energyStart = s.energy;
      const effCache = {};
      const effOf = t => (effCache[t] || (effCache[t] = towerEfficiency(t)));

      // ---------- 1. 英雄战术行为 ----------
      if (s.hero && s.hero.alive && s.wave.state === 'combat') {
        if (s.hero.novaCd <= 0) {
          let nc = 0;
          for (const e of enemies) if (Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 145) nc++;
          if (nc >= cfg.novaMinEnemies) { actions.push({ action: 'nova' }); s.hero.novaCd = 8; }
        }
        const lastOrder = env.heroOrder || { gx: -1, gy: -1, at: -99 };
        const coreX = CORE.x * 40 + 60, coreY = CORE.y * 40 + 60;
        if (s.time - lastOrder.at > 2.2) {
          let target = null;
          const hpR = s.hero.maxHp ? s.hero.hp / s.hero.maxHp : 1;
          if (hpR < cfg.heroRetreatHpRatio) {
            target = { gx: CX, gy: CY - 2 };
          } else {
            // 爆破兽最紧急（引信激活且剩余时间短）优先拆引信
            let fuseDanger = null, minF = 999;
            for (const e of enemies) {
              if (e.type === 'demolisher' && e.fuseActive && e.fuseTimer !== undefined && e.fuseTimer < minF) { minF = e.fuseTimer; fuseDanger = e; }
            }
            if (fuseDanger && minF < 4.5) {
              target = pickStandSpot(fuseDanger.x, fuseDanger.y, 115, g);
            } else {
              // 找最靠近核心的敌群中心方向，驻守外圈火力交汇点
              let fx = 0, fy = 0, fw = 0;
              for (const e of enemies) {
                if (e.fly && enemies.length > 4) continue;
                const dc = Math.hypot(e.x - coreX, e.y - coreY);
                const wt = (e.type === 'demolisher' ? 3 : e.elite ? 2 : 1) * Math.max(0.2, 1 - dc / 900);
                fx += e.x * wt; fy += e.y * wt; fw += wt;
              }
              if (fw > 0) {
                const ang = Math.atan2(fy / fw - coreY, fx / fw - coreX);
                const px = coreX + Math.cos(ang) * cfg.heroOrbitRadius;
                const py = coreY + Math.sin(ang) * cfg.heroOrbitRadius;
                target = pickStandSpot(px, py, 40, g);
              }
            }
          }
          if (target) {
            const hdist = Math.hypot(s.hero.x - (target.gx * 40 + 20), s.hero.y - (target.gy * 40 + 20));
            if (hdist > 75) {
              actions.push({ action: 'moveTo', gx: target.gx, gy: target.gy, wait: false, dash: true });
              env.heroOrder = { gx: target.gx, gy: target.gy, at: s.time };
            }
          }
        }
      }

      // ---------- 2. 核心修复 ----------
      if (s.core.hp < s.core.maxHp * cfg.repairThreshold) {
        const cost = 40 + 8 * s.wave.idx;
        const critical = s.core.hp < s.core.maxHp * 0.32;
        let hp = s.core.hp, en = s.energy;
        const maxN = critical ? 8 : 2;
        for (let i = 0; i < maxN && hp < s.core.maxHp; i++) {
          if (en < cost) break;
          if (!critical && en - cost < cfg.repairReserveEnergy) break;
          actions.push({ action: 'repairCore' });
          en -= cost; hp = Math.min(s.core.maxHp, hp + 10);
        }
        s.energy = en;
        if (hp > s.core.hp) notes.push('修复核心');
      }

      // ---------- 3. 迷宫墙（预算受控） ----------
      const maxWalls = enabled.has('wall') ? Math.max(0, cfg.maxWalls | 0) : 0;
      if (maxWalls > 0 && towers.some(t => t.type === 'pulse' || t.type === 'laser')) {
        let wallsNow = towers.filter(t => t.type === 'wall').length;
        let wallBudget = Math.min(cfg.wallBudgetPerTick, maxWalls - wallsNow);
        const keep = cfg.wallKeepEnergy;
        for (const [wx, wy] of buildMazeOrder(g, s.portals)) {
          if (wallBudget-- <= 0) break;
          if (s.energy < (TOWERS.wall ? TOWERS.wall.cost : 15) + keep) break;
          if (towers.some(t => t.gx === wx && t.gy === wy) || builtCoords.has(wx + ',' + wy)) continue;
          s._isWallType = true;
          const wok = canBuildAt(g, s, wx, wy, TOWERS.wall, towers);
          s._isWallType = false;
          if (!wok) continue;
          const cost = TOWERS.wall.cost;
          actions.push({ action: 'build', type: 'wall', gx: wx, gy: wy });
          builtCoords.add(wx + ',' + wy);
          g.occupied[wy * COLS + wx] = 1; g.blocked[wy * COLS + wx] = 1;
          towers.push({ type: 'wall', gx: wx, gy: wy, x: wx * 40 + 20, y: wy * 40 + 20, lvl: 1, maxLvl: 5, upgradeCost: Math.round(cost * TIER.cost[0] / 5) * 5, range: 0 });
          s.energy -= cost;
          wallsNow++;
        }
      }

      // ---------- 4. 动态多目标贪心发育（建造 + 升级 + 英雄升级混合竞价，绝不死锁） ----------
      const atkCountOf = () => towers.filter(t => ['pulse', 'tesla', 'missile', 'laser', 'rift', 'execute'].includes(t.type)).length
        + actions.filter(a => a.action === 'build' && ['pulse', 'tesla', 'missile', 'laser', 'rift', 'execute'].includes(a.type)).length;
      const needOpeningPulse = towers.filter(t => t.type === 'pulse').length < 4;

      const cntType = t => towers.filter(x => x.type === t).length;
      const twOf = (t) => {
        let tw = cfg.typeWeights[t] || 0;
        // 性价比相对修正：被削弱的塔自动降权（下限 0.35 防止特殊塔完全消失，除非用户直接给 0）
        if (tw > 0) {
          const baseRef = { pulse: 9.4, tesla: 13, missile: 22, laser: 32, rift: 30, execute: 16, cryo: 20, emp: 15, graviton: 14, shield: 18, repair: 10, lava: 12, mire: 10, spore: 14, bomb: 12, mine: 10 };
          const ratio = effOf(t).score / (baseRef[t] || 45);
          tw *= Math.max(0.25, Math.min(2.6, Math.pow(ratio, 0.75)));
        }
        if (t === 'pulse' && w <= 5) tw *= cfg.earlyPulseBoost;
        if (t === 'missile' && w >= 6 && w <= 16) tw *= cfg.midMissileBoost;
        if (t === 'laser' && w >= 14) tw *= cfg.lateLaserBoost;
        if (t === 'rift' && (w < cfg.riftMinWave || effOf(t).score < 10)) tw = 0;
        if (t === 'laser' && w < cfg.laserMinWave) tw = 0;
        if (t === 'missile' && w < cfg.missileMinWave) tw = 0;
        if (t === 'repair' && w < 8) tw *= 0.25;
        if (t === 'shield' && w < 4) tw = 0;
        if (t === 'emp' && w < 7) tw *= 0.3;
        return tw;
      };

      const maxIterations = 16;
      let _infoCache = null, _infoBlockedSnap = null;
      let _spotCache = {}, _spotCacheValid = false;
      for (let iter = 0; iter < maxIterations; iter++) {
        if (s.energy < 15) break;
        let info;
        let dirty = !_infoCache || _infoBlockedSnap.length !== g.blocked.length;
        if (!dirty) for (let q = 0; q < N; q++) if (_infoBlockedSnap[q] !== g.blocked[q]) { dirty = true; break; }
        if (dirty) {
          info = computeInfo(g, s.portals); _infoCache = info; _infoBlockedSnap = Uint8Array.from(g.blocked);
          _spotCache = {}; _spotCacheValid = true; // 地块变化才失效落点缓存；纯升级/升英雄迭代复用
        }
        else info = _infoCache;

        // A. 最优塔升级
        let bestUp = null;
        for (const t of towers) {
          if (t.type === 'wall' || t.type === 'repair' || upgradedCoords.has(t.gx + ',' + t.gy)) continue;
          const cost = t.upgradeCost;
          if (cost === null || cost === undefined || cost > s.energy) continue;
          const def = TOWERS[t.type];
          if (!def || def.field || def.trap) continue;
          const sc = scoreUpgrade(t, def, TIER, effOf(t.type), info);
          if (sc > 0 && (!bestUp || sc > bestUp.sc)) bestUp = { t, cost, sc };
        }

        // B. 最优新建塔（按目标数量上限与阶段权重）
        let bestB = null;
        const atkNow = atkCountOf();
        const allowEconNonAtk = atkNow >= 5; // 至少 5 座主攻击塔后才扩控制/护盾/地表
        for (const type in cfg.typeWeights) {
          if (!enabled.has(type) || !TOWERS[type]) continue;
          const tw = twOf(type);
          if (tw <= 0) continue;
          const cap = cfg.towerCaps[type];
          const have = cntType(type) + actions.filter(a => a.action === 'build' && a.type === type).length;
          if (cap !== undefined && cap >= 0 && have >= cap) continue;
          if (!allowEconNonAtk && !['pulse', 'tesla', 'missile', 'laser'].includes(type)) continue;
          const def = TOWERS[type];
          if (s.energy < def.cost) continue;
          if (!_spotCacheValid || !(type in _spotCache)) {
            _spotCache[type] = findBestSpot(type, def, s, g, info);
          }
          const pos = _spotCache[type];
          if (pos && builtCoords.has(pos.gx + ',' + pos.gy)) {
            // 本轮该最优格已被占用，重新找次优格并更新缓存
            _spotCache[type] = findBestSpot(type, def, s, g, info);
          }
          const posFinal = _spotCache[type];
          if (!posFinal) continue;
          const sc = (tw * 100) / Math.pow(Math.max(10, def.cost), cfg.buildCostExp);
          if (!bestB || sc > bestB.sc) bestB = { type, def, pos: posFinal, sc, cost: def.cost };
        }

        // C. 英雄升级候选（花费占比约束，避免抽干防线）
        let heroCand = null;
        const heroTargetCap = w < cfg.heroMinWaveForHighLv ? Math.min(6, cfg.heroLevelTarget) : cfg.heroLevelTarget;
        if (s.hero && s.hero.upgradeCost !== null && s.hero.upgradeCost !== undefined && s.hero.level < Math.min(10, heroTargetCap) && s.energy >= s.hero.upgradeCost) {
          const hc = s.hero.upgradeCost;
          const shareOk = s.hero.level < 4 || hc <= s.energy * cfg.heroCostShare || (s.energy - hc) >= bestB?.cost;
          if (shareOk && (needOpeningPulse ? false : true)) {
            // 英雄升级价值：随等级增长折算 DPS 提升
            const sc = 165 * Math.pow(1.18, s.hero.level) / Math.pow(Math.max(20, hc), 0.34) * (cfg.heroUpgradeAggressive ? 1.6 : 1.15);
            heroCand = { cost: hc, sc };
          }
        }

        // 胜负竞价：把三类候选分数放在同一量纲比较
        // bestB.sc 大约 10~25；bestUp.sc 乘 upgradePriority；heroCand.sc 大约 20~50
        const bVal = bestB ? bestB.sc * 7.5 : -1;
        const uVal = bestUp ? bestUp.sc * (cfg.upgradePriority * (cfg.upgradeSpendRatio / 0.6)) : -1;
        const hVal = heroCand ? heroCand.sc : -1;

        // 攒钱拦截规则：若当前没钱买得起任何东西，或最贵目标只剩一点钱而买其它会反复重置，允许有限攒钱
        const maxOption = Math.max(
          bestB ? bestB.cost : 0,
          bestUp ? bestUp.cost : 0,
          heroCand ? heroCand.cost : 0
        );
        if (bVal < 0 && uVal < 0 && hVal < 0) {
          // 当前连最便宜的一步都执行不了：如果能量在攒某个可选贵目标且低于 maxSaveEnergy，停下等下轮；否则跳过（打破死锁）
          break;
        }

        // 决定执行哪一类
        if (hVal >= bVal && hVal >= uVal && heroCand) {
          actions.push({ action: 'upgradeHero' });
          s.energy -= heroCand.cost;
          s.hero.level++;
          s.hero.upgradeCost = heroUpgradeCostAt(s.hero.level);
          notes.push(`英雄 Lv.${s.hero.level}`);
          continue;
        }
        if (uVal >= bVal && bestUp) {
          doUpgrade(bestUp.t, bestUp.cost);
          continue;
        }
        if (bestB) {
          doBuild(bestB.type, bestB.pos.gx, bestB.pos.gy, bestB.def);
          continue;
        }
        break;

        function doBuild(type, gx, gy, def) {
          actions.push({ action: 'build', type, gx, gy });
          builtCoords.add(gx + ',' + gy);
          const idx = gy * COLS + gx;
          g.occupied[idx] = 1;
          if (!def.field && !def.trap) g.blocked[idx] = 1;
          towers.push({
            type, gx, gy, x: gx * 40 + 20, y: gy * 40 + 20,
            lvl: 1, maxLvl: def.maxLvl || 5,
            upgradeCost: Math.round(def.cost * (TIER.cost[0] || 0.8) / 5) * 5,
            range: def.range, cooldown: def.manual ? def.cd : 0, ready: false,
          });
          s.energy -= def.cost;
          notes.push(`建 ${type}(${gx},${gy})`);
        }
        function doUpgrade(t, cost) {
          actions.push({ action: 'upgrade', gx: t.gx, gy: t.gy });
          upgradedCoords.add(t.gx + ',' + t.gy);
          s.energy -= cost;
          t.lvl++;
          t.upgradeCost = t.lvl < (t.maxLvl || 5) && TIER.cost[t.lvl - 1] !== undefined
            ? Math.round(TOWERS[t.type].cost * TIER.cost[t.lvl - 1] / 5) * 5 : null;
        }
      }

      // 5) 处决者开火
      for (const a of planExecute(s, towers, enemies)) {
        if (!soldSetHas(a)) actions.push(a);
      }
      function soldSetHas(a) { return false; }

      // 6) 提前开波（吃奖励，但要求基础火力成型）
      const atkReady = towers.filter(t => ['pulse', 'missile', 'laser', 'tesla', 'rift', 'execute'].includes(t.type)).length;
      if (cfg.callEarlyEnabled && s.wave.state === 'prep' && s.wave.hasNext && s.wave.prepTimer > 2.5) {
        let ok = false;
        if (w <= 1) ok = atkReady >= cfg.callEarlyMinTowers;
        else {
          const spentThisTick = actions.length > 0;
          const plentyTime = s.wave.prepTimer >= 7;
          const coreSafe = s.core.hp > s.core.maxHp * 0.22 || s.energy < 40 + 8 * s.wave.idx;
          ok = atkReady >= Math.max(4, cfg.callEarlyMinTowers) && coreSafe && (!spentThisTick || plentyTime || s.wave.prepTimer < 8);
        }
        if (ok) {
          actions.push({ action: 'nextWave' });
          notes.push(`提前来袭(+${Math.round(s.wave.prepTimer * 2)}能量)`);
        }
      }

      // 7) 兼容经典迷宫严格开局：若 isClassic（老配置未指定新阵型），保留经典墙的补墙逻辑已基本覆盖
      return { actions, notes };
    }

    function heroUpgradeCostAt(level) {
      if (level >= 10) return null;
      const i = level - 1;
      const base = env.getTowerDefs() ? [80, 140, 220] : [80, 140, 220];
      return i < base.length ? base[i] : Math.round((base[2] * Math.pow(1.6, i - 2)) / 10) * 10;
    }

    function pickStandSpot(px, py, preferredR = 150, g = null) {
      const grid = g || env.getGrid();
      const gx0 = Math.floor(px / 40), gy0 = Math.floor(py / 40);
      let best = null, bestD = Infinity;
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const gx = gx0 + dx, gy = gy0 + dy;
          if (gx < 1 || gy < 1 || gx >= COLS - 1 || gy >= ROWS - 1) continue;
          const i = gy * COLS + gx;
          if (grid.blocked[i] || grid.noBuild[i] || grid.occupied[i]) continue;
          const tx = gx * 40 + 20, ty = gy * 40 + 20;
          const d = Math.hypot(tx - px, ty - py);
          const score = Math.abs(d - preferredR) + d * 0.15;
          if (score < bestD) { bestD = score; best = { gx, gy }; }
        }
      }
      return best;
    }

    function computeTrafficOnce(g, portals) {
      return computeInfo(g, portals);
    }

    return {
      cfg, tick, computeFlow, computeTrafficOnce, buildMazeOrder, canBuildAt, planExecute, towerEfficiency,
      WALL_PRESETS, normalizeGenome,
      resetCache() {},
    };
  }

  // 预置候选基因（供初始种子池使用）
  const SEED_GENOMES = [
    { name: '均衡进化初始', genome: {} },
    { name: '环形堡垒激光流', genome: { wallPreset: 1, maxWalls: 28, heroLevelTarget: 8, heroCostShare: 0.42, upgradePriority: 1.45, typeWeights: { laser: 2.1, missile: 1.4, pulse: 0.75, tesla: 1.0, rift: 0.9 } } },
    { name: '双翼蛇阵导弹海', genome: { wallPreset: 4, maxWalls: 32, heroLevelTarget: 7, heroCostShare: 0.36, typeWeights: { missile: 2.2, laser: 1.4, tesla: 1.3, pulse: 0.9, cryo: 0.6 } } },
    { name: '长蛇阵裂解穿甲', genome: { wallPreset: 2, maxWalls: 26, heroLevelTarget: 9, heroCostShare: 0.45, typeWeights: { rift: 1.7, laser: 1.6, missile: 1.1, emp: 0.65, cryo: 0.7 } } },
    { name: '堡垒控制混合流', genome: { wallPreset: 3, maxWalls: 30, heroLevelTarget: 7, heroCostShare: 0.4, typeWeights: { tesla: 1.6, missile: 1.7, cryo: 0.85, emp: 0.8, lava: 0.8, laser: 1.3 }, spotControlSynergy: 0.32 } },
  ];

  root.NeonBrain = { createBrain, DEFAULT_GENOME: normalizeGenome({}), WALL_PRESETS, SEED_GENOMES, normalizeGenome };
})(typeof window !== 'undefined' ? window : globalThis);
