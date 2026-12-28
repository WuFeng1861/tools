/**
 * 霓虹堡垒 · 无尽模式智能策略大脑 v3（纯 JS，无 DOM 依赖）
 *
 * 新特性（v3）：
 *  1. 严格建筑启用检查：所有建造候选（含处决者、城墙、炸弹）均按 env.getEnabledTypes() 实时过滤
 *  2. 属性自适应重训：动态读取 TOWERS 的实际造价/伤害/射速/百分比/范围/控制时长/护盾值计算性价比，
 *     用户在设置里修改建筑属性后，策略会自动调整各兵种的配比与升级优先级
 *  3. 英雄优先成长：英雄升级不再攒大额储备金，能量够就升（10 级英雄是核心战力）
 *  4. 攻城爆破兽(demolisher)应对：优先清理引信已激活/即将自爆的爆破兽，英雄可针对性拦截
 *  5. 严格动作冲突消解：本轮已出售/已拆塔位置绝不再执行升级；同一位置不重复建造；同目标升级合并
 */
(function (root) {
  'use strict';

  const DEFAULT_CFG = {
    cols: 29,
    rows: 19,
    core: { x: 13, y: 8, w: 3, h: 3 },
    maxWalls: 38,             // 蓝图墙上限
    minPortalPath: 10,        // 任意传送门最小路径长度
    repairThreshold: 0.6,     // 核心修复触发线（避免在漏怪时花天价能量反复补满核心拖垮经济）
    callEarlyEnabled: true,
    callEarlyMinTowers: 4,
    enableExecute: true,      // 若处决者已启用，是否使用
    executeMinNormals: 5,
    // 英雄升级策略：true = 优先升满（仍保留建造基础防线优先）
    heroUpgradeAggressive: true,
    heroReserveEnergy: 0,     // 英雄升级额外储备（0 表示够钱就升）
    // 可调权重（训练脚本可覆盖）
    wBuild: 1.0,
    wUpgrade: 1.0,
    meleeClearBias: 1.0,
  };

  function createBrain(env, userCfg = {}) {
    const cfg = Object.assign({}, DEFAULT_CFG, userCfg);
    const COLS = cfg.cols, ROWS = cfg.rows;
    const CORE = cfg.core;
    const CX = CORE.x + 1, CY = CORE.y + 1;
    const N = COLS * ROWS;
    let _mazeOrder = null;

    // 离线优化出的 38 面迷宫墙蓝图（平均路径 39.5 格）
    const BLUEPRINT_WALLS = [
      [22, 10], [23, 9], [24, 8], [4, 8], [5, 9], [4, 10], [17, 12], [13, 12],
      [19, 4], [18, 3], [16, 3], [2, 9], [18, 11], [9, 5], [9, 14], [12, 15],
      [18, 9], [14, 5], [15, 4], [17, 3], [13, 6], [12, 6], [11, 6], [10, 5],
      [3, 8], [25, 8], [26, 9], [18, 14], [15, 13], [11, 14], [10, 13], [13, 16],
      [14, 13], [16, 12], [19, 14], [12, 13], [19, 11], [20, 10],
    ];

    function computeFlow(blocked) {
      const dist = new Int16Array(N).fill(-1);
      const q = new Int32Array(N);
      let head = 0, tail = 0;
      for (let y = CORE.y; y < CORE.y + CORE.h; y++) {
        for (let x = CORE.x; x < CORE.x + CORE.w; x++) {
          const i = y * COLS + x;
          if (dist[i] !== 0) { dist[i] = 0; q[tail++] = i; }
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
      return { traffic, portalDists, pathSet };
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

    function buildMazeOrder(g, portals) {
      if (!_mazeOrder) _mazeOrder = BLUEPRINT_WALLS.map(p => p.slice());
      return _mazeOrder;
    }

    // 检查放置建筑是否合法（包含不造孤岛、不造三面死胡同单格、不卡在黑名单格）
    function canBuildAt(g, s, gx, gy, def, towers) {
      if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return false;
      const i = gy * COLS + gx;
      if (g.blocked[i] || g.noBuild[i] || g.occupied[i]) return false;
      if (towers && towers.some(t => t.gx === gx && t.gy === gy)) return false;
      if (env.buildBlacklist && env.buildBlacklist.get(gx + ',' + gy) > (s.time || 0)) {
        if (!def || (!def.trap && !def.field)) return false;
      }
      if (!def || (!def.trap && !def.field)) {
        if (s.hero && s.hero.alive && Math.floor(s.hero.x / 40) === gx && Math.floor(s.hero.y / 40) === gy) return false;
        const before = computeFlow(g.blocked);
        g.blocked[i] = 1;
        const d = computeFlow(g.blocked);
        let ok = true;
        for (const p of s.portals) if (d[p.gy * COLS + p.gx] < cfg.minPortalPath) { ok = false; break; }
        if (ok) for (let k = 0; k < N; k++) {
          if (k !== i && !g.blocked[k] && before[k] >= 0 && d[k] < 0) { ok = false; break; }
        }
        // 禁止 3 面封闭死胡同（外围），防止怪挤进口袋
        if (ok) {
          let bxCnt = 0;
          if (gx > 0 && g.blocked[i - 1]) bxCnt++;
          if (gx < COLS - 1 && g.blocked[i + 1]) bxCnt++;
          if (gy > 0 && g.blocked[i - COLS]) bxCnt++;
          if (gy < ROWS - 1 && g.blocked[i + COLS]) bxCnt++;
          if (bxCnt >= 3 && (Math.abs(gx - CX) > 2 || Math.abs(gy - CY) > 2)) ok = false;
        }
        g.blocked[i] = 0;
        if (!ok) return false;
        if (s.hero && s.hero.alive) {
          const hgx = Math.floor(s.hero.x / 40), hgy = Math.floor(s.hero.y / 40);
          if (hgx >= 0 && hgy >= 0 && hgx < COLS && hgy < ROWS && d[hgy * COLS + hgx] < 0) return false;
        }
      }
      return true;
    }

    // ---------------- 属性自适应性价比模型 ----------------
    // 根据实时 TOWERS 数值计算一座塔的“等效每秒贡献”（输出+百分比+控制折算），再除以造价
    function towerEfficiency(type) {
      const T = env.getTowerDefs()[type];
      if (!T) return { score: 0, dps: 0, aoe: false };
      const cost = Math.max(1, T.cost);
      let dps = 0, control = 0, special = 0;

      if (T.dmg && T.rate) {
        dps = T.dmg * T.rate;
        if (type === 'pulse') dps *= 0.72; // 考虑护甲（基础12伤害扣甲后衰减明显）
      }
      if (type === 'tesla') {
        // 连锁伤害：主目标100% + 后续70%/49%
        const chain = Math.min(4, Math.max(1, T.chain || 3));
        let chainMul = 0, m = 1;
        for (let i = 0; i < chain; i++) { chainMul += m; m *= 0.7; }
        dps = T.dmg * T.rate * chainMul * 0.9; // 群怪修正
      } else if (type === 'missile') {
        dps = T.dmg * T.rate * 1.85; // AoE 对群等效放大，但飞行/稀疏场景打折
      } else if (type === 'laser') {
        dps = T.dmg * 1.35; // 无视护甲 + 递增至 2.2 倍
      } else if (T.pct) {
        // 百分比伤害折算：假设目标血量随波次提升（约 300~3000），百分比伤害折合固定 DPS
        const pctDmg = T.pct.normal * 900 + T.pct.elite * 350;
        dps = pctDmg * T.rate;
        special += 18; // 对 Boss 额外价值
      }
      if (T.slow && type === 'cryo') {
        control += T.slow * 120; // 减速延长火力输出时间
      }
      if (T.slow && T.field) {
        control += T.slow * 90;
      }
      if (T.stun && T.rate) {
        // 眩晕覆盖率 = min(1, stun * rate)，但精英/Boss 有抗性
        const cov = Math.min(1, T.stun * T.rate * 1.3);
        control += cov * 95;
        dps += (T.dmg || 0) * T.rate * 0.6;
      }
      if (T.pull && T.rate) {
        control += Math.min(0.9, T.pull / 220) * 55;
        dps += (T.dmg || 0) * T.rate * 0.5;
      }
      if (T.shield) {
        const regen = T.regen || 1;
        special += (T.shield * 0.35 + regen * 5) / 1.6;
      }
      if (T.manual) {
        // 处决者：靠手动打，AI 自动开炮收益折算
        special += 35;
      }
      if (T.field && type === 'mire') {
        control += (T.corrodeDmg || 0) * 2;
      }

      // 性价比归一化：把数值折算到 0~100 量纲（50 能量脉冲约 = 24 dps -> eff 约 0.48）
      const eff = (dps * 1.0 + control * 0.45 + special * 1.2) / (cost * 0.05);
      return { score: eff, dps, control };
    }

    // 目标配额：根据当前启用的塔集合和它们自适应性价比动态生成
    function targetQuotas(s, enabled) {
      const w = s.wave.idx + (s.wave.state === 'prep' ? 1 : 0);
      const baseTargets = {
        pulse:   w <= 4 ? 6 : w <= 9 ? 9 : 11,
        tesla:   w < 4 ? 0 : w < 8 ? 5 : 14,
        missile: w < 4 ? 0 : w < 8 ? 5 : w < 14 ? 10 : 16,
        cryo:    w < 2 ? 0 : w < 6 ? 1 : w < 10 ? 3 : 4,
        mire:    w < 6 ? 0 : 3,
        shield:  w < 4 ? 0 : w < 12 ? 2 : 3,
        emp:     w < 9 ? 0 : w < 16 ? 3 : 5,
        graviton:w < 12 ? 0 : 3,
        laser:   w < 5 ? 0 : w < 10 ? 5 : w < 18 ? 12 : 26,
        rift:    w < 8 ? 0 : w < 14 ? 5 : w < 22 ? 12 : 24,
        execute: cfg.enableExecute ? (w < 7 ? 0 : w < 14 ? 4 : 9) : 0,
        repair:  w < 8 ? 0 : w < 15 ? 2 : 4,
      };
      const effMap = {};
      for (const k of Object.keys(baseTargets)) {
        effMap[k] = towerEfficiency(k);
        if (!enabled.has(k)) baseTargets[k] = 0;
      }
      // 动态缩放辅助/控制塔的配额：根据“当前值 vs 默认性价比基准”的衰减比例减少配额
      const DEFAULT_EFF_REF = { pulse: 34.5, tesla: 48, missile: 52, cryo: 58, mire: 42, shield: 58, emp: 52, graviton: 48, laser: 48, rift: 44, execute: 35, repair: 25 };
      for (const k of Object.keys(DEFAULT_EFF_REF)) {
        if (!baseTargets[k] || k === 'repair' || k === 'cryo') continue;
        const ratio = effMap[k].score / DEFAULT_EFF_REF[k];
        if (ratio < 0.85) {
          const scale = Math.max(0.2, ratio / 0.85);
          baseTargets[k] = Math.max(k === 'emp' || k === 'graviton' || k === 'shield' ? 1 : 2, Math.round(baseTargets[k] * scale));
        }
      }
      // 爆破兽时代需要维修站持续修复被炸建筑
      if (w >= 10 && enabled.has('repair')) baseTargets.repair = Math.max(baseTargets.repair || 0, w < 25 ? 2 : 4);
      return { targets: baseTargets, effMap };
    }

    function findBestSpot(type, def, s, g, info) {
      const TIER = env.getTier();
      const range = def.range * TIER.range[0];
      const isGround = !!def.field || !!def.trap;
      const scored = [];
      const ctrlTowers = s.towers.filter(t => t.type === 'cryo' || t.type === 'emp');

      for (let gy = 1; gy < ROWS - 1; gy++) {
        for (let gx = 1; gx < COLS - 1; gx++) {
          const i = gy * COLS + gx;
          if (g.noBuild[i] || g.occupied[i]) continue;
          if (!isGround && g.blocked[i]) continue;

          const px = gx * 40 + 20, py = gy * 40 + 20;
          const dCore = Math.hypot(gx - CX, gy - CY);
          let q = 0;

          if (isGround) {
            if (!info.pathSet[i] || dCore < 3 || dCore > 15) continue;
            let nearSame = 0;
            for (const t of s.towers) if (t.type === type && Math.hypot(t.gx - gx, t.gy - gy) < 2.6) nearSame++;
            if (nearSame > 0) continue;
            q = info.traffic[i] * 5;
          } else if (type === 'shield') {
            const dCorePx = Math.hypot(px - (CORE.x * 40 + 60), py - (CORE.y * 40 + 60));
            if (dCorePx > range + 45) continue;
            let nearSh = 0;
            for (const t of s.towers) if (t.type === 'shield') nearSh += Math.hypot(t.x !== undefined ? t.x - px : t.gx * 40 + 20 - px, t.y !== undefined ? t.y - py : t.gy * 40 + 20 - py) < range ? 1 : 0;
            q = 60 - nearSh * 18 - Math.abs(dCorePx - range * 0.6) * 0.05;
          } else if (type === 'repair') {
            q = 30 - dCore * 2;
          } else {
            const cov = trafficAround(info.traffic, px, py, range);
            if (cov < 1.0) continue;
            q = cov;

            if (type === 'missile') {
              q *= dCore >= 4 && dCore <= 15 ? 1.2 : 0.95;
            } else if (type === 'laser' || type === 'rift' || type === 'pulse' || type === 'tesla') {
              let ctrlNear = 0;
              for (const ct of ctrlTowers) if (Math.hypot(ct.gx - gx, ct.gy - gy) * 40 <= range * 0.95) ctrlNear++;
              q *= 1 + Math.min(0.5, ctrlNear * 0.12);
              // 避开怪物拆家圈（掠夺者 52px、泰坦 70px）
              let minPathDistPx = 999;
              for (let yy = Math.max(0, gy - 3); yy <= Math.min(ROWS - 1, gy + 3); yy++) {
                for (let xx = Math.max(0, gx - 3); xx <= Math.min(COLS - 1, gx + 3); xx++) {
                  if (info.pathSet[yy * COLS + xx]) minPathDistPx = Math.min(minPathDistPx, Math.hypot(xx - gx, yy - gy) * 40);
                }
              }
              if (minPathDistPx >= 82) q *= 1.4;
              else if (minPathDistPx < 55) q *= 0.6;
              if (dCore < 2.5) q *= 0.5;
              if (type === 'laser') {
                let sameNear = 0;
                for (const t of s.towers) if (t.type === 'laser' && Math.hypot(t.gx - gx, t.gy - gy) < 2.5) sameNear++;
                q *= 1 / (1 + sameNear * 0.3);
              }
            } else if (type === 'cryo') {
              let nearCryo = 0;
              for (const t of s.towers) if (t.type === 'cryo' && Math.hypot(t.gx - gx, t.gy - gy) * 40 < range * 0.8) nearCryo++;
              q *= nearCryo === 0 ? 1.5 : nearCryo === 1 ? 0.6 : 0.2;
              if (dCore < 3.2) q *= 0.5;
            } else if (type === 'emp') {
              if (dCore < 3) q *= 0.5;
            } else if (type === 'execute') {
              q = trafficAround(info.traffic, px, py, range);
              if (dCore < 3) q *= 0.7;
            }
          }
          scored.push({ gx, gy, q });
        }
      }
      scored.sort((a, b) => b.q - a.q);
      for (let i = 0; i < Math.min(60, scored.length); i++) {
        const c = scored[i];
        if (canBuildAt(g, s, c.gx, c.gy, def, s.towers)) return { gx: c.gx, gy: c.gy, quality: c.q };
      }
      return null;
    }

    function findWallSpot(s, g) {
      const maze = buildMazeOrder(g, s.portals);
      let tested = 0;
      for (const [gx, gy] of maze) {
        const i = gy * COLS + gx;
        if (g.occupied[i] || g.blocked[i]) continue;
        if (env.buildBlacklist && env.buildBlacklist.get(gx + ',' + gy) > (s.time || 0)) continue;
        tested++;
        if (tested > 22) break;
        if (Math.abs(gx - CX) <= 2 && Math.abs(gy - CY) <= 2) continue;
        if (!canBuildAt(g, s, gx, gy, { cost: 15 }, s.towers)) continue;
        return { gx, gy };
      }
      return null;
    }

    // 升级规划：直接按“升级带来的等效 DPS/控制提升 ÷ 升级费用”打分（自适应属性修改）
    function planUpgrade(s, info, excludeCoords, reserveEnergy) {
      const TOWERS = env.getTowerDefs(), TIER = env.getTier();
      const energy = s.energy - reserveEnergy;
      const w = s.wave.idx + 1;
      let best = null;

      for (const t of s.towers) {
        if (t.type === 'wall' || t.type === 'repair') continue;
        const key = t.gx + ',' + t.gy;
        if (excludeCoords && excludeCoords.has(key)) continue;
        const cost = t.upgradeCost;
        if (cost === null || cost === undefined || cost > energy) continue;
        const maxL = t.maxLvl || 5;
        if (t.lvl >= maxL) continue;
        const def = TOWERS[t.type];
        if (!def || def.field || def.trap) continue;

        const px = t.x !== undefined ? t.x : t.gx * 40 + 20;
        const py = t.y !== undefined ? t.y : t.gy * 40 + 20;
        const range = t.range || def.range || 120;
        const cov = t.type === 'shield' ? 10 : trafficAround(info.traffic, px, py, range);
        if (cov < 0.5) continue;

        const curEff = towerEfficiency(t.type).score;
        // 下一等级属性倍率（stat/rate 提升约 1.5~1.7x，费用倍率 0.8/1.4/2.0/3.0）
        const statGain = (TIER.stat[t.lvl] || 2.5) / (TIER.stat[t.lvl - 1] || 1);
        const rateGain = (TIER.rate[t.lvl] || 1.2) / (TIER.rate[t.lvl - 1] || 1);
        const valMul = def.pct ? (1 + 0.35 / (1 + 0.35 * (t.lvl - 1))) : def.manual ? (1 + 0.25 / (1 + 0.25 * (t.lvl - 1))) * Math.sqrt(rateGain) : Math.sqrt(statGain * rateGain);
        const covF = Math.min(1.8, cov / 18);
        const typeUpMul = (cfg.upgradeTypeMultipliers && cfg.upgradeTypeMultipliers[t.type]) || 1;
        const value = curEff * valMul * covF * typeUpMul * (1 + Math.min(1.0, w * 0.015));
        const score = (value * 45) / Math.pow(cost, 0.62) * 10;

        if (!best || score > best.score) best = { gx: t.gx, gy: t.gy, type: t.type, lvl: t.lvl, cost, score };
      }
      return best;
    }

    function planExecute(s, towers, enemies) {
      const acts = [];
      const enabledNow = env.getEnabledTypes ? env.getEnabledTypes() : null;
      if (!cfg.enableExecute || (enabledNow && !enabledNow.has('execute')) || !enemies.length) return acts;
      const ready = towers.filter(t => t.type === 'execute' && (t.ready || t.cooldown <= 0));
      if (!ready.length) return acts;

      const planned = [];
      let bossesMaxHp = 0, elitesMaxHp = 0;
      for (const e of enemies) {
        if (e.type === 'boss') bossesMaxHp = Math.max(bossesMaxHp, e.maxHp);
        if (e.elite) elitesMaxHp = Math.max(elitesMaxHp, e.maxHp);
      }
      for (const t of ready) {
        const blast = 46 * (1 + 0.08 * (t.lvl - 1)) + 16;
        const R2 = blast * blast;
        const cands = [], buckets = new Map();
        for (const e of enemies) {
          if (e.elite || e.type === 'boss' || e.type === 'demolisher') cands.push(e);
          const k = (e.x >> 5) + ',' + (e.y >> 5);
          let b = buckets.get(k);
          if (!b) { b = { x: 0, y: 0, n: 0 }; buckets.set(k, b); }
          b.x += e.x; b.y += e.y; b.n++;
        }
        for (const b of buckets.values()) if (b.n >= 3) cands.push({ x: b.x / b.n, y: b.y / b.n });
        let best = null;
        for (const c of cands.slice(0, 90)) {
          if (Math.hypot(c.x - t.x, c.y - t.y) > t.range) continue;
          let normals = 0, elites = 0, bosses = 0, demolishers = 0, normHp = 0;
          for (const e of enemies) {
            if (Math.hypot(e.x - c.x, e.y - c.y) > blast) continue;
            if (e.type === 'boss') bosses++;
            else if (e.elite) elites++;
            else { normals++; normHp += e.maxHp; if (e.type === 'demolisher') demolishers++; }
          }
          const value = normals * (10 + Math.min(30, (normHp / Math.max(1, normals)) / 50))
                      + demolishers * 30
                      + elites * Math.min(150, elitesMaxHp * 0.0035)
                      + bosses * Math.min(400, bossesMaxHp * 0.0005);
          const worth = bosses >= 1 || elites >= 1 || demolishers >= 1 || normals >= cfg.executeMinNormals || (normals >= 1 && enemies.length <= 8);
          if (!worth) continue;
          let pen = 0;
          for (const p of planned) if (Math.hypot(p.x - c.x, p.y - c.y) < 80) pen += 120;
          const sc = value - pen;
          if (!best || sc > best.sc) best = { x: c.x, y: c.y, sc };
        }
        if (best && best.sc > 0) {
          planned.push(best);
          acts.push({ action: 'fireExecute', gx: t.gx, gy: t.gy, x: Math.round(best.x), y: Math.round(best.y) });
        }
      }
      return acts;
    }

    // ---------------- 主决策入口 ----------------
    function tick(snap, extra = {}) {
      const s = Object.assign({}, snap);
      // 复制塔并去重坐标（防御异常重复）
      const seenTower = new Set();
      const towers = (extra.towers || s.towers || []).filter(t => {
        const k = t.gx + ',' + t.gy;
        if (seenTower.has(k)) return false;
        seenTower.add(k); return true;
      }).map(t => Object.assign({}, t));
      const enemies = extra.enemies || [];
      s.towers = towers;
      const actions = [];
      const notes = [];
      if (s.state !== 'playing') return { actions, notes };

      // 本轮动作冲突跟踪：
      // soldOrRemovedCoords: 本轮已发 sell 的坐标（绝不能再对这些格子发 upgrade）
      // builtCoords: 本轮已发 build 的坐标（绝不能再对这些格子发 sell/upgrade/build）
      // upgradedCoords: 本轮已发 upgrade 的坐标（同目标合并为一次请求，配合 batch 内顺序执行可控）
      const soldCoords = new Set();
      const builtCoords = new Set();
      const upgradedCoords = new Set();

      const g = env.getGrid();
      if (env.syncOccupiedFromTowers) env.syncOccupiedFromTowers(g, towers);
      const enabled = env.getEnabledTypes ? env.getEnabledTypes() : new Set(Object.keys(env.getTowerDefs()));
      const waveNum = s.wave.idx + (s.wave.state === 'prep' ? 1 : 0);
      const TOWERS = env.getTowerDefs();

      // 1) 英雄/爆破兽脱困：不再随意拆塔（避免误拆好塔和 sell 冲突），主要靠英雄隔墙射击清残怪
      if (enemies.length && s.wave.state === 'combat') {
        const stuckMap = env.stuckMap || (env.stuckMap = new Map());
        const nowT = s.time || 0;
        let urgent = null, bestDur = 0;
        for (const e of enemies) {
          if (e.fly) continue;
          const key = `${Math.round(e.x / 24)},${Math.round(e.y / 24)}`;
          let rec = stuckMap.get(key);
          if (!rec || Math.hypot(e.x - rec.x, e.y - rec.y) > 28) {
            stuckMap.set(key, { x: e.x, y: e.y, since: nowT });
            continue;
          }
          const dur = nowT - rec.since;
          if (dur > 12 && dur > bestDur) { bestDur = dur; urgent = { e, dur }; }
        }
        if (stuckMap.size > 250) { for (const k of stuckMap.keys()) { stuckMap.delete(k); if (stuckMap.size < 120) break; } }

        // 攻城爆破兽引信危急或怪卡墙：指挥英雄前去支援
        let fuseDanger = null, fuseMin = 999;
        for (const e of enemies) {
          if (e.type === 'demolisher' && e.fuseActive && e.fuseTimer !== undefined && e.fuseTimer < fuseMin) {
            fuseMin = e.fuseTimer; fuseDanger = e;
          }
        }

        // 智能英雄作战走位：不频繁打断寻路（间隔 >= 2.5s 或目标点偏移 > 100px 才重发 moveTo）
        const lastOrder = env.heroOrder || { gx: -1, gy: -1, at: -99 };
        const canOrder = nowT - lastOrder.at > 2.5;
        const orderHeroTo = (gx, gy, label) => {
          if (!canOrder && Math.hypot(gx - lastOrder.gx, gy - lastOrder.gy) < 3) return false;
          if (canOrder || nowT - lastOrder.at > 4) {
            actions.push({ action: 'moveTo', gx, gy, wait: false, dash: true });
            env.heroOrder = { gx, gy, at: nowT };
            if (label) notes.push(label);
            return true;
          }
          return false;
        };

        // 敌人密集点与核心外围最紧前线的位置，让英雄去迎击（伤害×速度叠满后非常可观）
        let threatCenter = null;
        if (enemies.length) {
          // 给敌人按“离核心距离越近威胁越大 + 爆破兽优先 + 精英加权”聚类打分
          let bx = 0, by = 0, bw = 0;
          for (const e of enemies) {
            if (e.fly) continue;
            const dCorePx = Math.hypot(e.x - (CORE.x * 40 + 60), e.y - (CORE.y * 40 + 60));
            const wgt = 1 + (e.type === 'demolisher' ? 4 : 0) + (e.elite ? 2 : 0) + Math.max(0, 400 - dCorePx) * 0.005;
            bx += e.x * wgt; by += e.y * wgt; bw += wgt;
          }
          if (bw > 0) threatCenter = { x: bx / bw, y: by / bw };
        }

        const heroHpRatio = s.hero && s.hero.maxHp ? s.hero.hp / s.hero.maxHp : 1;
        let heroTarget = null;
        if (s.hero && s.hero.alive) {
          if (heroHpRatio < 0.28) {
            // 残血撤回核心中心旁的安全格回血/等重生
            heroTarget = { gx: CX, gy: CY - 2, label: null };
          } else if (fuseDanger && fuseMin < 4.0) {
            heroTarget = pickStandSpot(fuseDanger.x, fuseDanger.y, 140) || (urgent ? pickStandSpot(urgent.e.x, urgent.e.y, 150) : null);
          } else if (urgent && bestDur > 22) {
            heroTarget = pickStandSpot(urgent.e.x, urgent.e.y, 155);
          } else {
            // 平时驻守核心外侧火力交汇区：选当前距离核心较近的一大波敌群方向，站在核心外约 3.2 格处稳稳输出
            let front = null, minD = 999;
            for (const e of enemies) {
              if (e.fly) continue;
              const d = Math.hypot(e.x - (CORE.x * 40 + 60), e.y - (CORE.y * 40 + 60));
              if (d < minD) { minD = d; front = e; }
            }
            const ang = front ? Math.atan2(front.y - (CORE.y * 40 + 60), front.x - (CORE.x * 40 + 60)) : -Math.PI / 2;
            const rad = 135;
            heroTarget = pickStandSpot((CORE.x * 40 + 60) + Math.cos(ang) * rad, (CORE.y * 40 + 60) + Math.sin(ang) * rad, 0);
            if (!enemies.length) heroTarget = { gx: 13, gy: 11, label: null };
          }
        }

        if (heroTarget && s.hero) {
          const hdist = Math.hypot(s.hero.x - (heroTarget.gx * 40 + 20), s.hero.y - (heroTarget.gy * 40 + 20));
          if (hdist > 90) orderHeroTo(heroTarget.gx, heroTarget.gy, heroTarget.label);
        }

        // 新星清群：周围 150px 内有 3 只以上敌人时释放
        if (s.hero && s.hero.alive && s.hero.novaCd <= 0) {
          let nearCnt = 0;
          for (const e of enemies) if (Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 145) nearCnt++;
          if (nearCnt >= 3) actions.push({ action: 'nova' });
        }
      }

      // 2) 核心维修（阈值以下才修；危急时全力修复，否则保留足够能量造塔升级）
      const criticalHp = s.core.hp < s.core.maxHp * 0.35;
      if (s.core.hp < s.core.maxHp * cfg.repairThreshold) {
        const cost = 40 + 8 * s.wave.idx;
        let hpNow = s.core.hp, enNow = s.energy;
        const maxPerTick = criticalHp ? 10 : 3;
        for (let i = 0; i < maxPerTick && hpNow < s.core.maxHp; i++) {
          if (enNow < cost) break;
          if (!criticalHp && enNow - cost < 150) break;
          actions.push({ action: 'repairCore' });
          enNow -= cost; hpNow = Math.min(s.core.maxHp, hpNow + 10);
          notes.push('修复核心');
        }
        s.energy = enNow;
      }

      // 5) 发育游标队列（步进式，可跨多步交错，由训练参数调节比例）
      const tm = cfg.typeMultipliers || {};
      const countT = (type) => towers.reduce((n, t) => n + (t.type === type ? 1 : 0), 0);
      const atkCount = towers.reduce((n, t) => n + (['pulse', 'tesla', 'missile', 'laser', 'rift', 'execute'].includes(t.type) ? 1 : 0), 0);
      const effEmp = towerEfficiency('emp').score;
      const effGrav = towerEfficiency('graviton').score;
      const effShield = towerEfficiency('shield').score;
      const riftW = tm.rift !== undefined ? tm.rift : 1;

      // 队列元素：{ k:'b', t, targetCum }（该类型累计应达到 targetCum）
      const stepList = [];
      const B = (t, targetCum) => { if (enabled.has(t) && targetCum > 0) stepList.push({ k: 'b', t, targetCum: Math.round(targetCum) }); };
      const H = (lv) => stepList.push({ k: 'h', lv });
      const U = (n, types, maxLv = 4) => stepList.push({ k: 'u', n, types, maxLv });

      // 动态性价比过滤：被削弱的塔种自动降低配额或转为更划算的主力塔
      const effRift = towerEfficiency('rift').score;
      const effCryo = towerEfficiency('cryo').score;
      const useRift = effRift >= 22;                  // 裂解被大削（300造价/0.15射速）时自动放弃强配
      const riftMul = useRift ? Math.min(1.4, effRift / 44) * riftW : 0;
      const cryoN = effCryo >= 35 ? 1 : 0;            // 冷凝被削后控制用少量即可
      const upTypes = ['laser', 'missile', 'tesla', 'pulse'].concat(useRift ? ['rift'] : []);
      let cum = {};
      const addCum = (t, inc) => { cum[t] = (cum[t] || 0) + Math.max(1, Math.round(inc)); B(t, cum[t]); };

      // 发育顺序（脉冲过渡 -> 英雄与导弹主力 -> 激光群伤/穿甲 -> 英雄冲满级与塔等级）
      addCum('pulse', 5); H(3); if (cryoN) addCum('cryo', cryoN); addCum('tesla', 2);
      addCum('missile', Math.max(2, 3 * (tm.missile || 1))); addCum('pulse', 3); H(5);
      addCum('missile', 3 * (tm.missile || 1)); addCum('laser', 4 * (tm.laser || 1));
      U(4, ['pulse', 'tesla', 'missile'], 3);
      addCum('laser', 5 * (tm.laser || 1)); H(7);
      if (useRift) addCum('rift', 3 * riftMul); else addCum('missile', 3 * (tm.missile || 1));
      addCum('missile', 4 * (tm.missile || 1));
      U(6, upTypes, 4); H(8);
      addCum('laser', 8 * (tm.laser || 1)); if (useRift) addCum('rift', 5 * riftMul);
      U(12, upTypes, 5); H(10);
      if (enabled.has('execute') && cfg.enableExecute) addCum('execute', 8);
      addCum('laser', 10 * (tm.laser || 1)); if (useRift) addCum('rift', 8 * riftMul); else addCum('missile', 8 * (tm.missile || 1));
      if (effShield >= 42) B('shield', 2); else if (effShield >= 30) B('shield', 1);
      if (effEmp >= 22) B('emp', 2);
      if (effGrav >= 22) B('graviton', 1);
      B('repair', 2); B('mire', 2); B('cryo', cryoN ? 2 : 1);
      for (let i = 0; i < 40; i++) {
        B('laser', (cum.laser || 20) + 20); cum.laser = (cum.laser || 20) + 20;
        if (useRift) { B('rift', (cum.rift || 5) + 6); cum.rift = (cum.rift || 5) + 6; }
        else { B('missile', (cum.missile || 15) + 6); cum.missile = (cum.missile || 15) + 6; }
        B('missile', (cum.missile || 15) + 4); cum.missile = (cum.missile || 15) + 4;
        U(20, upTypes, 5);
      }

      const wallDeaths = env.wallDeathCounts || (env.wallDeathCounts = new Map());
      const prevWalls = env.prevWallCoords || (env.prevWallCoords = new Set());
      const curWallSet = new Set();
      for (const t of towers) if (t.type === 'wall') curWallSet.add(t.gx + ',' + t.gy);
      for (const k of prevWalls) if (!curWallSet.has(k)) wallDeaths.set(k, (wallDeaths.get(k) || 0) + 1);
      env.prevWallCoords = curWallSet;
      const everBuilt = env.everBuiltWalls || (env.everBuiltWalls = new Set());

      // 城墙骨架阶段：在开局 4 座脉冲塔建成后，一次性集中建墙（建墙时攒够整数钱或直接用富余能量建完），
      // 不再在后续每轮买塔途中穿插买墙截流。
      const wallsPlacedEver = env.everBuiltWalls || (env.everBuiltWalls = new Set());
      if (enabled.has('wall') && countT('pulse') >= 4) {
        const unbuiltWalls = buildMazeOrder(g, s.portals).filter(([x, y]) => {
          const k = x + ',' + y;
          return !wallsPlacedEver.has(k) && !towers.some(t => t.gx === x && t.gy === y) && !builtCoords.has(k);
        });
        if (unbuiltWalls.length > 0) {
          // 按优先级顺序每次建最多 4 面（预算 <= 60 能量），绝不影响贵塔/英雄升级的主攒钱进程
          let wallBudget = 4, wallSpent = 0;
          for (const [wx, wy] of unbuiltWalls) {
            if (wallBudget-- <= 0 || s.energy - 15 < 0) break;
            if (canBuildAt(g, s, wx, wy, TOWERS.wall, towers)) {
              actions.push({ action: 'build', type: 'wall', gx: wx, gy: wy });
              builtCoords.add(wx + ',' + wy);
              wallsPlacedEver.add(wx + ',' + wy);
              g.occupied[wy * COLS + wx] = 1; g.blocked[wy * COLS + wx] = 1;
              s.energy -= TOWERS.wall.cost;
              notes.push(`建迷宫墙(${wx},${wy})`);
            }
          }
        }
      }

      // 英雄升级硬优先（独立于游标）：第 1 波建满 4 攻击塔后，英雄未满级时只要能量够升级费即升
      if (s.hero && s.hero.upgradeCost !== null && s.hero.upgradeCost !== undefined && cfg.heroUpgradeAggressive) {
        const atkNow = towers.filter(t => ['pulse', 'tesla', 'missile', 'laser', 'rift'].includes(t.type)).length + actions.filter(a => a.action === 'build' && ['pulse', 'tesla', 'missile', 'laser', 'rift'].includes(a.type)).length;
        if (atkNow >= 4) {
          let hLvVirt = s.hero.level || 1;
          let hCostVirt = s.hero.upgradeCost;
          const hcosts = [80, 140, 220];
          let heroCanUp = 2;
          while (heroCanUp-- > 0 && hCostVirt !== null && s.energy >= hCostVirt + (s.wave.idx < 3 ? 40 : 0)) {
            // 避免占用当前游标贵塔即将攒够的尾款（比如能量 200 英雄花 140 后剩 60，不影响大局才升）
            actions.push({ action: 'upgradeHero' });
            s.energy -= hCostVirt;
            hLvVirt++;
            const iNext = hLvVirt - 1;
            hCostVirt = hLvVirt >= 10 ? null : iNext < 3 ? hcosts[iNext] : Math.round(220 * Math.pow(1.6, iNext - 2) / 10) * 10;
            notes.push(`英雄优先升级 Lv.${hLvVirt}`);
          }
          s.hero.level = hLvVirt; s.hero.upgradeCost = hCostVirt;
        }
      }

      // 游标进度（仅在游戏时间倒流时重置）
      const prog = env.stepCursor || (env.stepCursor = { idx: 0, upDone: 0, lastTime: -1 });
      if (s.time !== undefined && prog.lastTime > s.time + 3) { prog.idx = 0; prog.upDone = 0; }
      if (s.time !== undefined) prog.lastTime = s.time;

      // 收集当前 step 游标（注意：用“期望累计数 vs 场上实际数 + 本轮已下达建造数”判定完成，既准确又不怕死亡漏补）
      const builtCountOf = (t) => actions.filter(a => a.action === 'build' && a.type === t).length;
      let step = null;
      while (prog.idx < stepList.length) {
        const st = stepList[prog.idx];
        if (st.k === 'b') {
          if (!enabled.has(st.t) || (st.t === 'execute' && !cfg.enableExecute)) { prog.idx++; continue; }
          // 若场上该类型数 + 本轮新建数已达到该步累计目标，前进游标
          if (countT(st.t) + builtCountOf(st.t) >= st.targetCum) { prog.idx++; prog.upDone = 0; continue; }
          step = st; break;
        }
        if (st.k === 'h') {
          const hLvNow = s.hero ? s.hero.level : 10;
          if (hLvNow + actions.filter(a => a.action === 'upgradeHero').length >= st.lv) { prog.idx++; prog.upDone = 0; continue; }
          step = st; break;
        }
        if (st.k === 'u') {
          if (prog.upDone >= st.n) { prog.idx++; prog.upDone = 0; continue; }
          const canMore = towers.some(t => st.types.includes(t.type) && t.lvl < st.maxLv && t.upgradeCost !== null && !upgradedCoords.has(t.gx + ',' + t.gy));
          if (!canMore) { prog.idx++; prog.upDone = 0; continue; }
          step = st; break;
        }
      }

      let budget = 14, guard = 0;
      while (budget-- > 0 && guard++ < 20) {
        const curInfo = computeTrafficOnce(g, s.portals);
        const excludeUp = new Set([...soldCoords, ...builtCoords, ...upgradedCoords]);
        const up = planUpgrade(s, curInfo, excludeUp, 0);

        let wallCand = null;
        if (enabled.has('wall') && (atkCount >= 4 || countT('pulse') >= 3)) {
          const hasMore = buildMazeOrder(g, s.portals).some(([x, y]) => {
            const k = x + ',' + y;
            return !towers.some(t => t.type === 'wall' && t.gx === x && t.gy === y)
              && !builtCoords.has(k) && !everBuilt.has(k) && !(wallDeaths.get(k) >= 1);
          });
          if (hasMore && s.energy >= TOWERS.wall.cost) {
            const wc = findWallSpot(s, g);
            if (wc && !builtCoords.has(wc.gx + ',' + wc.gy) && !everBuilt.has(wc.gx + ',' + wc.gy)) wallCand = wc;
          }
        }

        // 若当前游标步完成或不可执行，则推进游标
        const advanceStepIfDone = () => {
          if (!step) return true;
          if (step.k === 'b') {
            if (countT(step.t) + builtCountOf(step.t) >= step.targetCum) { prog.idx++; prog.upDone = 0; return true; }
          } else if (step.k === 'h') {
            if ((s.hero ? s.hero.level : 10) >= step.lv) { prog.idx++; prog.upDone = 0; return true; }
          } else if (step.k === 'u') {
            if (prog.upDone >= step.n) { prog.idx++; prog.upDone = 0; return true; }
          }
          return false;
        };

        if (!step) {
          // 队列完成：全力升级主力 + 扩塔
          if (up && s.energy >= up.cost) { doUpgrade(up); continue; }
          let builtAny = false;
          for (const t of ['laser', 'missile', 'tesla', 'pulse']) {
            if (!enabled.has(t) || s.energy < TOWERS[t].cost) continue;
            const pos = findBestSpot(t, TOWERS[t], s, g, curInfo);
            if (pos && !builtCoords.has(pos.gx + ',' + pos.gy)) { doBuild(t, pos.gx, pos.gy, TOWERS[t]); builtAny = true; break; }
          }
          if (builtAny) continue;
          if (wallCand) { doBuild('wall', wallCand.gx, wallCand.gy, TOWERS.wall); continue; }
          break;
        }

        if (step.k === 'h') {
          const hc = s.hero ? s.hero.upgradeCost : null;
          if (s.hero && hc !== null && hc !== undefined && s.energy >= hc) {
            actions.push({ action: 'upgradeHero' });
            s.energy -= hc;
            s.hero.level = (s.hero.level || 1) + 1;
            const hcosts = [80, 140, 220], iNext = s.hero.level - 1;
            s.hero.upgradeCost = s.hero.level >= 10 ? null : iNext < 3 ? hcosts[iNext] : Math.round(220 * Math.pow(1.6, iNext - 2) / 10) * 10;
            notes.push(`英雄升 Lv.${s.hero.level}`);
            continue;
          }
          // 纯攒钱升英雄：绝不在此分支买墙或花大钱截流！
          break;
        }

        if (step.k === 'b') {
          // 关键：并行穿插升级池（训练参数 upgradeSpendRatio 控制升级预算占总现金比例）
          const upRatio = cfg.upgradeSpendRatio !== undefined ? cfg.upgradeSpendRatio : 0.6;
          if (up && s.energy >= up.cost && (up.cost <= s.energy * upRatio || s.energy >= up.cost * 3)) {
            // 若当前步塔缺口很急（场上该塔数量为 0 且不是 pulse）且买得起，先建塔
            if (step.t !== 'pulse' && countT(step.t) === 0 && s.energy >= TOWERS[step.t].cost) {
              const posU = findBestSpot(step.t, TOWERS[step.t], s, g, curInfo);
              if (posU && !builtCoords.has(posU.gx + ',' + posU.gy)) { doBuild(step.t, posU.gx, posU.gy, TOWERS[step.t]); continue; }
            }
            doUpgrade(up); prog.upDone++;
            continue;
          }
          const def = TOWERS[step.t];
          if (s.energy >= def.cost) {
            const pos = findBestSpot(step.t, def, s, g, curInfo);
            if (pos && !builtCoords.has(pos.gx + ',' + pos.gy)) { doBuild(step.t, pos.gx, pos.gy, def); continue; }
            // 没位置可建该类型，跳过本步
            prog.idx++; prog.upDone = 0; break;
          }
          // 纯攒钱建目标塔：不买墙、不买便宜塔截流！
          break;
        }

        if (step.k === 'u') {
          const upInGroup = findGroupUpgrade(towers, curInfo, step.types, step.maxLv, s.energy, excludeUp);
          if (upInGroup) { doUpgrade(upInGroup); prog.upDone++; continue; }
          break; // 攒钱升级，不被买墙/买便宜塔截流
        }

        function doBuild(type, gx, gy, def) {
          actions.push({ action: 'build', type, gx, gy });
          builtCoords.add(gx + ',' + gy);
          if (type === 'wall') everBuilt.add(gx + ',' + gy);
          s.energy -= def.cost;
          const idx = gy * COLS + gx;
          g.occupied[idx] = 1;
          if (!def.field && !def.trap) g.blocked[idx] = 1;
          towers.push({
            type, gx, gy, x: gx * 40 + 20, y: gy * 40 + 20,
            lvl: 1, maxLvl: type === 'bomb' ? 1 : 5,
            upgradeCost: Math.round(def.cost * (env.getTier().cost[0] || 0.8) / 5) * 5,
            range: def.range, cooldown: def.manual ? def.cd : 0, ready: false,
          });
          notes.push(`建 ${type}(${gx},${gy})`);
        }
        function doUpgrade(u) {
          actions.push({ action: 'upgrade', gx: u.gx, gy: u.gy });
          upgradedCoords.add(u.gx + ',' + u.gy);
          s.energy -= u.cost;
          const tw = towers.find(t => t.gx === u.gx && t.gy === u.gy);
          if (tw) {
            const TIER = env.getTier();
            const nextCostIdx = tw.lvl;
            tw.lvl++;
            tw.upgradeCost = tw.lvl < (tw.maxLvl || 5) && TIER.cost[nextCostIdx] !== undefined
              ? Math.round(TOWERS[tw.type].cost * TIER.cost[nextCostIdx] / 5) * 5 : null;
          }
          notes.push(`升 ${u.type}(${u.gx},${u.gy})`);
        }
      }

      // 5) 处决者自动开火
      for (const a of planExecute(snap, towers, enemies)) {
        if (!soldCoords.has(a.gx + ',' + a.gy)) actions.push(a);
      }

      // 6) 激进提前开波（脚本部署耗时极短，不需要像真人一样干等准备倒计时）：
      //    - 第 1 波：建好至少 3 座攻击塔就立刻提前开波，吃下剩余 ~25 秒 ×2 = +50 能量奖励滚雪球；
      //    - 后续波：准备阶段能买的塔/能升的级都买了（或已在攒钱），只要剩余准备时间 > 2.5 秒（奖励 >= 5 能量）
      //      且场上没有需要立即用钱拦截的紧急威胁，就立刻提前开波——边打边继续建造/升级，节省时间且白拿奖励。
      const atkReadyCount = towers.filter(t => ['pulse', 'missile', 'laser', 'tesla', 'rift', 'execute'].includes(t.type)).length;
      const preActions = actions.filter(a => a.action === 'build' || a.action === 'upgrade' || a.action === 'upgradeHero' || a.action === 'repairCore').length;
      let shouldEarly = false;
      if (cfg.callEarlyEnabled && s.wave.state === 'prep' && s.wave.hasNext && s.wave.prepTimer > 2.5) {
        if (s.wave.idx === 0) {
          shouldEarly = atkReadyCount >= 3;
        } else {
          // 本波已完成一波集中部署（或准备时间还剩一半以上且当前处于攒钱状态）且核心没有崩盘危险
          const canStillSpend = preActions === 0; // 本轮已无可买（钱不够），继续等只会空耗倒计时
          const plentyTimeLeft = s.wave.prepTimer >= 8;
          const coreSafeEnough = s.core.hp > s.core.maxHp * 0.2 || s.energy < 40 + 8 * s.wave.idx;
          if (atkReadyCount >= 3 && coreSafeEnough && (canStillSpend || plentyTimeLeft)) shouldEarly = true;
        }
      }
      if (shouldEarly) {
        actions.push({ action: 'nextWave' });
        notes.push(`提前来袭(+${Math.round(s.wave.prepTimer * 2)}能量)`);
      }

      // 终极防冲突过滤（保险层）：
      // - sell 坐标后绝不出现 upgrade；build 后绝不出现 sell；upgrade 同一坐标去重合并；
      // - 同一坐标 build 去重；
      const finalActions = [];
      const seenBuild = new Set(), seenUp = new Set(), seenSell = new Set();
      const sellSet = new Set(finalSellSet(actions));
      function finalSellSet(list) {
        const s = new Set();
        for (const a of list) if (a.action === 'sell') s.add(a.gx + ',' + a.gy);
        return s;
      }
      // 若同一格既有 build 又有 sell，取消 sell（保留新建）
      for (const a of actions) {
        const k = a.gx !== undefined ? a.gx + ',' + a.gy : '';
        if (a.action === 'sell') {
          if (seenBuild.has(k)) continue;
          if (seenSell.has(k)) continue;
          seenSell.add(k);
          // 把前面已经 push 的 upgrade 过滤掉
          for (let i = finalActions.length - 1; i >= 0; i--) {
            if (finalActions[i].action === 'upgrade' && finalActions[i].gx === a.gx && finalActions[i].gy === a.gy) finalActions.splice(i, 1);
          }
          finalActions.push(a);
        } else if (a.action === 'upgrade') {
          if (seenSell.has(k) || seenBuild.has(k) || seenUp.has(k)) continue;
          seenUp.add(k);
          finalActions.push(a);
        } else if (a.action === 'build') {
          if (seenBuild.has(k) || seenSell.has(k)) continue;
          seenBuild.add(k);
          finalActions.push(a);
        } else {
          finalActions.push(a);
        }
      }

      return { actions: finalActions, notes };
    }

    function heroUpgradeCountThisTick(s, actions) {
      return actions.filter(a => a.action === 'upgradeHero').length;
    }

    function findGroupUpgrade(towers, info, types, maxLv, energy, excludeUp) {
      let best = null, bestScore = -1;
      for (const t of towers) {
        if (!types.includes(t.type) || t.lvl >= maxLv || t.upgradeCost === null || t.upgradeCost === undefined) continue;
        if (t.upgradeCost > energy || excludeUp.has(t.gx + ',' + t.gy)) continue;
        const px = t.x !== undefined ? t.x : t.gx * 40 + 20;
        const py = t.y !== undefined ? t.y : t.gy * 40 + 20;
        const cov = trafficAround(info.traffic, px, py, t.range || 120);
        const sc = cov / Math.pow(t.upgradeCost, 0.4);
        if (sc > bestScore) { bestScore = sc; best = { gx: t.gx, gy: t.gy, cost: t.upgradeCost, type: t.type, lvl: t.lvl }; }
      }
      return best;
    }

    function pickStandSpot(px, py, preferredR = 150) {
      const gx0 = Math.floor(px / 40), gy0 = Math.floor(py / 40);
      const g = env.getGrid();
      let best = null, bestD = Infinity;
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const gx = gx0 + dx, gy = gy0 + dy;
          if (gx < 1 || gy < 1 || gx >= COLS - 1 || gy >= ROWS - 1) continue;
          const i = gy * COLS + gx;
          if (g.blocked[i] || g.noBuild[i]) continue;
          const tx = gx * 40 + 20, ty = gy * 40 + 20;
          const d = Math.hypot(tx - px, ty - py);
          const score = Math.abs(d - preferredR) + d * 0.15;
          if (score < bestD) { bestD = score; best = { gx, gy, label: `英雄拦截(${gx},${gy})` }; }
        }
      }
      return best;
    }

    function computeTrafficOnce(g, portals) {
      return tracePaths(computeFlow(g.blocked), portals);
    }

    return {
      cfg, tick, computeFlow, computeTrafficOnce, buildMazeOrder, canBuildAt, planUpgrade, planExecute,
      towerEfficiency,
      resetCache() { _mazeOrder = null; },
    };
  }

  root.NeonBrain = { createBrain, DEFAULT_CFG };
})(typeof window !== 'undefined' ? window : globalThis);
