'use strict';

// ============================ 敌人 ============================
class Enemy {
  constructor(type, x, y, game, entry, affixes) {
    const d = ENEMIES[type];
    this.type = type;
    this.def = d;
    this.x = x; this.y = y;
    // 精英：携带免疫词条的强化个体（Boss 不会成为精英），生命与赏金大幅提升
    this.affixes = affixes && type !== 'boss' ? affixes.slice() : [];
    this.elite = this.affixes.length > 0;
    this.immune = { slow: false, stun: false, pull: false };
    for (const a of this.affixes) this.immune[a] = true;
    this.r = d.r * (this.elite ? ELITE.sizeMul : 1);
    this.maxHp = Math.round(d.hp * game.waveHpMul * (this.elite ? ELITE.hpMul[this.affixes.length - 1] : 1));
    this.hp = this.maxHp;
    this.speed = d.speed * game.waveSpeedMul;
    this.atk = game.waveAtkMul;
    // 漏怪时对核心造成的伤害倍率（独立封顶，不随 999 倍攻击倍率一起膨胀）
    this.coreAtk = game.waveCoreAtkMul != null ? game.waveCoreAtkMul : this.atk;
    this.armor = d.armor || 0;
    this.dirA = 0;
    this.entry = entry || null;
    this.slow = 0; this.slowAcc = 0;
    this.stun = 0; this.pull = null;
    // 黏性走廊路径点（锁定走廊格中心，走到附近才切换下一点，确保 90° 拐角零擦墙）
    this._wpX = x; this._wpY = y; this._wpValid = false;
    // 攻城爆破兽：进入建筑范围启动自爆倒计时；累计受击伤害达 defuseDmg 拆除引信（不再自爆）
    this.fuseActive = false;
    this.fuseTimer = d.fuseTime || 8;
    this.fuseDefused = false;      // 是否已拆除引信
    this.fuseDmgTaken = 0;         // 本轮激活后累计承受伤害（用于拆引信判定）
    this.fuseWave = game.waveIdx || 1; // 生成时所在波次（决定拆引信伤害阈值，随波次成长并封顶）
    this.fuseNeedDmg = defuseDmgForWave(this.fuseWave);
    this.fuseTarget = null;
    // 地面元素区域附加的异常状态：灼烧（火）、腐蚀削甲（水/酸）、中毒（草/毒）
    this.burn = 0; this.burnDps = 0;
    this.poison = 0; this.poisonDps = 0;
    this.corrode = 0; this.armorShred = 0;
    this._fieldBuf = 0; this._fieldBufT = 0;
    this.pushX = 0; this.pushY = 0;
    this.contactCd = 0; this.attackCd = 0.6;
    this.summonCd = d.summonEvery || 0;
    this.healCd = d.healEvery || 0;
    this.flash = 0; this.phase = rand(TAU);
    this.dead = false; this.progress = 0;
    this.chasing = false; this.attacking = null; this.age = 0;
    if (entry) this.dirA = Math.atan2(entry.y - y, entry.x - x);
    if (type === 'boss') {
      this.lagHp = this.maxHp;
      this.lagWait = 0;
      this._lastBars = Math.max(1, Math.ceil(this.maxHp / BOSS_BAR_UNIT));
      this.barBreakT = 0;
    }
  }
  get fly() { return !!this.def.fly; }
  get name() { return this.elite ? `精英·${this.def.name}` : this.def.name; }
  // 控制抗性（0 ~ 1）：精英对应词条为完全免疫；Boss 自带部分抗性
  get slowRes() { return this.immune.slow ? 1 : (this.def.stunRes ? 0.5 : 0); }
  get stunRes() { return this.immune.stun ? 1 : (this.def.stunRes || 0); }
  get pullRes() { return this.immune.pull ? 1 : (this.def.stunRes ? 0.5 : 0); }
  // 当前有效护甲：受腐蚀沼泽等削甲效果影响，最低为 0
  get effArmor() { return Math.max(0, this.armor - (this.corrode > 0 ? this.armorShred : 0)); }
  // 普通敌人可被秒杀；精英与 Boss 只承受百分比伤害
  get canExecute() { return !this.elite && this.type !== 'boss'; }

  // 精英免疫反馈：控制被无效化时弹出提示。按控制类型分别限频（各自独立），画面飘字过多时让位给赏金等提示
  blockFx(game, kind, text, gap = 1.5) {
    const t = this._blockT || (this._blockT = {});
    const last = t[kind] === undefined ? -99 : t[kind];
    if (game.time - last < gap || game.floats.length > 24) return;
    t[kind] = game.time;
    game.addFloat(this.x, this.y - this.r - 50, text, ELITE.color, 11); // 从徽记上方升起，避免遮住词条
  }

  // 根据流场决定下一个移动目标点（黏性路径点：锁定走廊格中心，接近 8px 内才切换下一点）
  // 几何保证：内墙角距走廊格中心 20√2≈28.28px，碰撞半径<=18px + 8px 偏移 = 26px < 28.28px，过 90° 弯永不撞内角
  steerTarget(game) {
    const gx = tileOf(this.x), gy = tileOf(this.y);
    if (this.fly) { this._wpValid = false; return { x: game.coreCX, y: game.coreCY }; }
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return this.entry || { x: game.coreCX, y: game.coreCY };

    // 猎杀者 / 自爆虫追击英雄时使用寻路流场目标（黏性点规则相同）
    if (this.def.chaseR && game.chaseFlow.valid && game.hero.alive) {
      const cd = game.chaseFlow.at(gx, gy);
      if (cd >= 0 && cd * TILE <= this.def.chaseR) {
        this.chasing = true;
        if (cd <= 1) { this._wpValid = false; return { x: game.hero.x, y: game.hero.y, isHero: true }; }
        const n = game.chaseFlow.next(gx, gy);
        if (n) return this._stickyTileWaypoint(game, n[0], n[1], game.chaseFlow, gx, gy);
      }
    }

    // 直冲型地面怪：沿“忽略建筑、只避静态地形”的最短路径直奔核心；挡路建筑由拆建筑逻辑处理
    const flow = (this.def.pathMode === 'direct' && game.directFlow && game.directFlow.valid) ? game.directFlow : game.flow;
    const d = flow.at(gx, gy);
    if (d <= 1) {
      // 最后进核心的一步：瞄准“怪物到核心矩形边界的垂直投影点”，确保正对核心面直线进入，
      // 绝不斜插核心大矩形的四角形成死角（核心中心 cx,cy 对角线切入会被 120×120 矩形边缘挡死）
      this._wpValid = false;
      const L = game.core.x * TILE, T = game.core.y * TILE;
      const R = L + game.core.w * TILE, B = T + game.core.h * TILE;
      const px = clamp(this.x, L, R), py = clamp(this.y, T, B);
      if (px === this.x || py === this.y) {
        // 已水平或垂直对齐核心某一条边：直线朝核心内部中心推进
        if (this.x <= L || this.x >= R) return { x: game.coreCX, y: this.y };
        return { x: this.x, y: game.coreCY };
      }
      // 位于对角格：瞄准核心最近的角稍偏内的点沿边缘切向汇入（此处由 flow.next 保证先在相邻格对齐）
      const n = flow.next(gx, gy);
      if (n) return { x: tileC(n[0]), y: tileC(n[1]) };
      return { x: game.coreCX, y: game.coreCY };
    }

    // 若当前路径点仍有效且未到达（距离 >= 8px），且朝向它的方向仍是沿流场推进（或它在相邻格），继续前往该点
    if (this._wpValid) {
      const wgx = Math.floor(this._wpX / TILE), wgy = Math.floor(this._wpY / TILE);
      const wd = flow.at(wgx, wgy);
      // 路径点仍在通往核心的有效路径上，且距离 >= 8px：锁定它继续走
      if (wd >= 0 && dist(this.x, this.y, this._wpX, this._wpY) >= 8) {
        // 防止当前位置本身已贴着墙且路径点穿过墙体（例如刚被分离推偏）：当当前格流场差值相差 <=1 时继续前往
        return { x: this._wpX, y: this._wpY };
      }
    }

    // 选择流场下一格作为新路径点
    const n = flow.next(gx, gy);
    if (!n) { this._wpValid = false; return { x: game.coreCX, y: game.coreCY }; }
    // 流场重算后，若已到达旧路径点所在格且离新下一格更远，也可直接选新下一格
    this._wpX = tileC(n[0]); this._wpY = tileC(n[1]); this._wpValid = true;
    return { x: this._wpX, y: this._wpY };
  }

  _stickyTileWaypoint(game, nx, ny, flowField, gx, gy) {
    if (this._wpValid) {
      const wgx = Math.floor(this._wpX / TILE), wgy = Math.floor(this._wpY / TILE);
      const wd = flowField.at(wgx, wgy);
      if (wd >= 0 && dist(this.x, this.y, this._wpX, this._wpY) >= 8) return { x: this._wpX, y: this._wpY };
    }
    this._wpX = tileC(nx); this._wpY = tileC(ny); this._wpValid = true;
    return { x: this._wpX, y: this._wpY };
  }

  // 位移：保留碰撞体积，直接朝黏性路径点直线运动；圆与实心瓦片做精确碰撞解算（法向滑动，不斜穿拐角）
  applyDisplacement(game, dx, dy) {
    if (this.fly) { this.x += dx; this.y += dy; return; }
    // 怪物对墙碰撞半径最大 18px（保证 40px 单格走廊留有安全间隙；怪物之间的体积碰撞仍用原始半径 e.r）
    const r = Math.min(this.r * 0.86, 18);
    const ox = this.x, oy = this.y;
    // 若起点已被分离力挤进墙内，先用碰撞解算拉回最近合法位置
    const s0 = game.resolveCircleWalls(ox, oy, r);
    let nx = s0.x + dx, ny = s0.y + dy;
    const res = game.resolveCircleWalls(nx, ny, r);
    this.x = clamp(res.x, this.r, VIEW_W - this.r);
    this.y = clamp(res.y, this.r, VIEW_H - this.r);
  }

  update(dt, game) {
    this.age += dt;
    this.flash = Math.max(0, this.flash - dt * 6);
    if (this.contactCd > 0) this.contactCd -= dt;
    if (this.type === 'boss') {
      if (this.barBreakT > 0) this.barBreakT = Math.max(0, this.barBreakT - dt);
      if (this.lagWait > 0) this.lagWait = Math.max(0, this.lagWait - dt);
      else if (this.lagHp > this.hp) {
        const diff = this.lagHp - this.hp;
        this.lagHp = Math.max(this.hp, this.lagHp - Math.max(BOSS_BAR_UNIT * 0.9, diff * 4.5) * dt);
      } else {
        this.lagHp = this.hp;
      }
    }
    // 减速值来自上一帧各冷凝力场与地面区域的累加
    this.slow = Math.min(0.8, this.slowAcc);
    this.slowAcc = 0;

    // 灼烧 / 中毒持续伤害与腐蚀削甲计时：伤害按 0.25s 合并结算，避免每帧最小 1 点放大伤害
    let dot = 0;
    if (this.burn > 0) {
      this.burn -= dt;
      dot += this.burnDps * dt;
      if (this.burn <= 0) { this.burn = 0; this.burnDps = 0; }
    }
    if (this.poison > 0) {
      this.poison -= dt;
      dot += this.poisonDps * dt;
      if (this.poison <= 0) { this.poison = 0; this.poisonDps = 0; }
    }
    if (this.corrode > 0) {
      this.corrode -= dt;
      if (this.corrode <= 0) { this.corrode = 0; this.armorShred = 0; }
    }
    this._fieldBuf += dot;
    this._fieldBufT += dt;
    if (this._fieldBufT >= 0.25) {
      const chunk = this._fieldBuf, mul = 0.25 / this._fieldBufT;
      this._fieldBuf = 0; this._fieldBufT = 0;
      if (chunk > 0.5) {
        this.takeDamage(chunk, game, { ignoreArmor: true });
        if (this.dead) return;
        if (game.time - (this._dotFloatT || -9) > 1.0 && game.floats.length < 30) {
          this._dotFloatT = game.time;
          const col = this.burn > 0 ? '#ff7a45' : this.poison > 0 ? '#a4ff3e' : '#3ddc97';
          game.addFloat(this.x, this.y - this.r - 6, `-${Math.max(1, Math.round(chunk / mul))}`, col, 10);
        }
      }
    }

    let dx = 0, dy = 0;
    // 拉扯 / 击退（眩晕时同样生效）
    if (this.pull) {
      const p = this.pull;
      p.t -= dt;
      const l = dist(this.x, this.y, p.cx, p.cy) || 1;
      dx += ((p.cx - this.x) / l) * p.vel * dt;
      dy += ((p.cy - this.y) / l) * p.vel * dt;
      if (p.t <= 0) this.pull = null;
    }
    // 分离位移已由 separate() 在帧初写入位置，这里只负责自身寻路位移
    this.pushX = 0; this.pushY = 0;

    if (this.stun > 0) {
      this.stun -= dt;
      this.attacking = null; this.chasing = false;
    } else {
      const sp = this.speed * (1 - this.slow * (1 - this.slowRes));
      this.chasing = false; this.attacking = null;

      if (this.def.heal) {
        this.healCd -= dt;
        if (this.healCd <= 0) { this.healCd = this.def.healEvery; game.healerPulse(this); }
      }
      if (this.def.summonEvery) {
        this.summonCd -= dt;
        if (this.summonCd <= 0) { this.summonCd = this.def.summonEvery; game.bossSummon(this); }
      }
      // 拆建筑：掠夺者 / 泰坦等主动拆附近建筑；所有开启「拆建筑」的怪会拆掉沿途建筑；
      // 直冲型（不绕路）只会拆挡在身前 / 贴身阻挡的建筑物
      const canSiege = this.def.siege || this.def.pathMode === 'direct';
      if (canSiege && !this.fly) {
        const b = this.def.pathMode === 'direct'
          ? this.findBlockingBuilding(game, this.def.bldRange || 48)
          : game.nearestBuilding(this.x, this.y, this.def.bldRange || 46);
        if (b) {
          this.attacking = b;
          this.attackCd -= dt;
          if (this.attackCd <= 0) {
            this.attackCd = 1;
            const dmg = (this.def.bldDmg > 0 ? this.def.bldDmg : 12) * this.atk;
            b.takeDamage(dmg, game);
            game.spawnBurst(b.cx, b.cy, COLORS.red, 8, 140);
            game.shake(2);
          }
          this.dirA = rotateTowards(this.dirA, Math.atan2(b.cy - this.y, b.cx - this.x), 8 * dt);
        }
      }
      // 攻城爆破兽：进入任意非陷阱/非地表建筑范围内，启动倒计时；倒计时结束立即自爆伤害周围建筑
      if (this.def.fuseTime) this.updateFuse(dt, game);

      if (!this.attacking) {
        const tgt = this.steerTarget(game);
        if (tgt) {
          const desired = Math.atan2(tgt.y - this.y, tgt.x - this.x);
          const turn = this.type === 'boss' ? 2.5 : this.type === 'tank' ? 4 : 8;
          this.dirA = rotateTowards(this.dirA, desired, turn * dt);

          // 直接朝黏性走廊格中心移动（无额外横向偏移，杜绝往墙上偏）
          let mvx = tgt.x - this.x, mvy = tgt.y - this.y;
          const ml = Math.hypot(mvx, mvy);
          if (ml > 0.5) {
            // 记录本帧寻路意图方向，供 separate() 过滤向后推挤的分离力
            this._mvDx = mvx; this._mvDy = mvy;
            mvx = (mvx / ml) * sp * dt;
            mvy = (mvy / ml) * sp * dt;
            // 只与正前方窄锥角内的同向车保持车距（转弯口横向/斜向交叉车不触发急刹）
            const lead = this.findLeadEnemy(game, mvx, mvy);
            if (lead && lead.slowFactor < 1) {
              const scale = Math.max(0.55, lead.slowFactor); // 最小保持 55% 速度，排队缓行不停车
              mvx *= scale; mvy *= scale;
            }
            dx += mvx; dy += mvy;
          }
        }
      }
    }
    this.applyDisplacement(game, dx, dy);

    // 索敌用的“推进度”（越小越接近核心）
    if (this.fly) this.progress = dist(this.x, this.y, game.coreCX, game.coreCY) / TILE;
    else if (this.def.pathMode === 'direct' && game.directFlow && game.directFlow.valid) this.progress = game.directFlow.at(tileOf(this.x), tileOf(this.y));
    else this.progress = game.flow.at(tileOf(this.x), tileOf(this.y));

    // 抵达核心
    if (game.coreDist(this.x, this.y) <= this.r + 2) { game.enemyLeak(this); return; }

    // 与英雄接触
    const h = game.hero;
    if (h.alive && dist(this.x, this.y, h.x, h.y) < this.r + HERO.r - 2) {
      if (this.def.explode) { game.bomberExplode(this); return; }
      if (this.contactCd <= 0) {
        this.contactCd = 0.7;
        h.takeDamage((this.def.contact || 8) * this.atk, game);
      }
    }
  }

  // 直冲型地面怪：找出挡在当前行进方向前方 / 贴身阻挡的建筑（旁边的、身后的建筑不理会）
  findBlockingBuilding(game, range) {
    let tx = game.coreCX, ty = game.coreCY;
    const tgt = this.steerTarget(game);
    if (tgt && Number.isFinite(tgt.x) && Number.isFinite(tgt.y)) { tx = tgt.x; ty = tgt.y; }
    let dx = tx - this.x, dy = ty - this.y;
    let dl = Math.hypot(dx, dy);
    if (dl < 4) { dx = game.coreCX - this.x; dy = game.coreCY - this.y; dl = Math.hypot(dx, dy) || 1; }
    const ux = dx / dl, uy = dy / dl;
    const cr = Math.min(this.r * 0.86, 18);
    const reach = Math.max(range || 48, cr + 30);
    let best = null, bestScore = Infinity;
    for (const t of game.towers) {
      if (t.dead || t.def.trap || t.def.field) continue;
      const ox = t.cx - this.x, oy = t.cy - this.y;
      const fwd = ox * ux + oy * uy;
      if (fwd < -cr) continue; // 身后的建筑不理会
      const lat = Math.abs(ox * uy - oy * ux);
      const d = Math.hypot(ox, oy);
      // 位于正前方窄锥内（会撞上）或已贴身顶住
      const blocking = (fwd > 0 && lat < cr + 26 && fwd < reach + 26) || d <= cr + 26;
      if (!blocking) continue;
      const score = d - fwd * 0.5;
      if (score < bestScore) { bestScore = score; best = t; }
    }
    return best;
  }

  // 体积排队跟车检测：只检查正前方窄锥角（约 ±35°）内的同向/缓行友军，避免拐角处把横穿的同伴误判为前车堵死路口
  findLeadEnemy(game, vx, vy) {
    const cands = game.queryEnemiesRadius(this.x, this.y, this.r + 22);
    let best = null, bestForward = Infinity;
    const vlen = Math.hypot(vx, vy) || 1;
    const ux = vx / vlen, uy = vy / vlen;
    for (let i = 0; i < cands.length; i++) {
      const o = cands[i];
      if (o === this || o.dead || o.fly !== this.fly) continue;
      const ox = o.x - this.x, oy = o.y - this.y;
      const forward = ox * ux + oy * uy;
      if (forward <= 0) continue;
      const minGap = this.r + o.r;
      if (forward > minGap + 3) continue;
      const lateral2 = Math.max(0, ox * ox + oy * oy - forward * forward);
      // 窄车道判定：横向偏移必须小于两怪半径和的 55%（只挡正对前方的车，不挡侧面并行/过弯的车）
      const latLimit = (this.r + o.r) * 0.55;
      if (lateral2 > latLimit * latLimit) continue;
      // 若对方正在朝垂直于我的方向快速走开（斜穿路口），不刹车
      if (o._lastVx !== undefined && (o._lastVx * ox + o._lastVy * oy) > 0.5 && Math.hypot(o._lastVx, o._lastVy) > 10) {
        // 对方也在向远离我的方向运动则不必急刹
      }
      if (forward < bestForward) { bestForward = forward; best = { ref: o, dist: forward, gap: minGap }; }
    }
    if (!best) return null;
    const ratio = (best.dist - best.gap + 1.5) / 3;
    return { slowFactor: Math.max(0.5, Math.min(1, ratio)), ref: best.ref };
  }

  // 攻城爆破兽的引信倒计时与自爆结算
  updateFuse(dt, game) {
    if (this.fuseDefused) { this.fuseActive = false; return; }
    if (this.stun > 0) return; // 眩晕暂停倒计时
    const R = this.def.fuseRange || 125;
    let inRange = false, closest = null, closestD = Infinity;
    for (let i = 0; i < game.towers.length; i++) {
      const t = game.towers[i];
      if (t.dead || t.def.trap || t.def.field) continue;
      const d = dist(this.x, this.y, t.cx, t.cy);
      if (d <= R) {
        inRange = true;
        if (d < closestD) { closestD = d; closest = t; }
      }
    }
    this.fuseActive = inRange;
    this.fuseTarget = closest;
    if (inRange) {
      // 引信累计受击伤害达到该波次阈值 -> 拆除引信（转化为普通近战怪，不再自爆）
      if (this.fuseDmgTaken >= (this.fuseNeedDmg || defuseDmgForWave(this.fuseWave))) {
        this.fuseDefused = true;
        this.fuseActive = false;
        if (game.addFloat) game.addFloat(this.x, this.y - this.r - 8, '引信已拆除', COLORS.lime, 11);
        return;
      }
      this.fuseTimer -= dt;
      if (this.fuseTimer <= 0) this.demolisherExplode(game);
    } else {
      // 离开建筑范围：引信回退（每秒回退 1 秒）并清空部分累计受击计数
      this.fuseTimer = Math.min(this.def.fuseTime || 8, this.fuseTimer + dt * 1.0);
      this.fuseDmgTaken = Math.max(0, this.fuseDmgTaken - dt * 20);
    }
  }

  demolisherExplode(game) {
    if (this.dead) return;
    this.dead = true;
    const R = this.def.blastR || 100, dmg = this.def.blastDmg || 110;
    // 对周围建筑（含城墙）造成范围伤害，护盾正常吸收
    for (let i = game.towers.length - 1; i >= 0; i--) {
      const t = game.towers[i];
      if (t.dead || t.def.trap || t.def.field) continue;
      const d = dist(this.x, this.y, t.cx, t.cy);
      if (d <= R + 20) {
        const falloff = 1 - 0.4 * clamp(d / (R + 20), 0, 1);
        t.takeDamage(dmg * this.atk * falloff, game);
      }
    }
    // 若核心也在爆炸范围内，对核心造成一定冲击伤害
    if (game.coreDist(this.x, this.y) < R) game.damageCore(this.def.coreDmg * 0.5 * this.atk);
    const h = game.hero;
    if (h.alive && dist(h.x, h.y, this.x, this.y) < R) h.takeDamage(dmg * 0.45 * this.atk, game);
    game.spawnExplosion(this.x, this.y, R, '#ff6a1a');
    game.shake(8);
    SFX.play('explode');
    UI.toast('攻城爆破兽自爆！附近建筑受损', 'warn');
  }

  takeDamage(amount, game, opts = {}) {
    if (this.dead || amount <= 0) return;
    const dmg = Math.max(1, amount - (opts.ignoreArmor ? 0 : this.effArmor));
    this.hp -= dmg;
    // 攻城爆破兽：受到攻击即累计引信拆解伤害（即使未被当场击杀，只要火力在打它就能拆掉引信）
    if (this.def.fuseTime && !this.fuseDefused) this.fuseDmgTaken += dmg;
    this.flash = 0.14;
    if (this.type === 'boss') {
      this.lagWait = 0.32;
      const curBars = this.hp > 0 ? Math.max(1, Math.ceil(this.hp / BOSS_BAR_UNIT)) : 0;
      if (curBars < this._lastBars) {
        this._lastBars = curBars;
        this.barBreakT = 0.32;
      }
    }
    if (this.hp <= 0) { this.dead = true; game.onEnemyKilled(this); }
  }

  // 百分比真实伤害：按最大生命的 fraction 结算，无视护甲
  takePct(fraction, game) {
    if (this.dead || fraction <= 0) return 0;
    const dmg = this.maxHp * fraction;
    this.takeDamage(dmg, game, { ignoreArmor: true });
    return dmg;
  }
  // 处决（处决者）：普通怪秒杀；若爆破兽引信被处决秒杀属正常击杀

  // 处决：普通敌人直接秒杀；精英与 Boss 改为承受最大生命百分比的伤害
  execute(game, pct) {
    if (this.dead) return;
    if (this.canExecute) { this.hp = 0; this.dead = true; game.onEnemyKilled(this); return; }
    this.takePct(this.type === 'boss' ? pct.boss : pct.elite, game);
  }
}

// ============================ 防御建筑 ============================
class Tower {
  constructor(type, gx, gy, maxLvl = MAX_LVL) {
    this.type = type;
    this.maxLvl = maxLvl;
    this.def = TOWERS[type];
    this.gx = gx; this.gy = gy;
    this.cx = tileC(gx); this.cy = tileC(gy);
    this.lvl = 1;
    this.cooldown = 0;
    this.angle = -Math.PI / 2;
    this.target = null; this.lastTarget = null;
    this.ramp = 1; this.wasFiring = false; this.firing = false; this.beam = null;
    this.anim = rand(TAU); this.flash = 0; this.recoil = 0;
    this.dead = false; this.tube = 0;
    this.regenDelay = 0; this.pool = 0;
    this.maxHp = 0; this.hp = 0;
    this.invested = this.def.cost;
    this.recalc();
    this.hp = this.maxHp;
    // 手动建筑部署后先充能一个完整冷却（避免“建造 → 发射 → 出售”反复套利）
    if (this.def.manual) this.cooldown = this.stats.cd;
    // 陷阱状态：聚变炸弹倒计时引爆，脉冲地雷需先布设
    this.fuse = this.def.fuse || 0;
    this.arm = this.stats.arm;
    this.armed = !(this.def.arm > 0);
  }
  recalc() {
    const d = this.def, l = this.lvl - 1;
    const oldMax = this.maxHp, oldShield = this.stats ? this.stats.shield : 0;
    this.maxHp = Math.round(d.hp * TIER.hp[l]);
    if (oldMax) this.hp = Math.min(this.maxHp, this.hp + (this.maxHp - oldMax));
    this.stats = {
      range: d.range * TIER.range[l],
      dmg: (d.dmg || 0) * TIER.stat[l],
      rate: (d.rate || 0) * TIER.rate[l],
      // 手动建筑：冷却随等级缩短，落点半径小幅扩大
      cd: d.cd ? d.cd / TIER.rate[l] : 0,
      blast: (d.blast || 0) * (1 + 0.08 * l),
      slow: (d.slow || 0) * (1 + 0.25 * l),
      stun: (d.stun || 0) * (1 + 0.35 * l),
      pull: (d.pull || 0) * TIER.stat[l],
      shield: (d.shield || 0) * TIER.stat[l],
      regen: (d.regen || 0) * TIER.stat[l],
      heal: (d.heal || 0) * TIER.stat[l],
      heroHeal: (d.heroHeal || 0) * TIER.stat[l],
      splash: (d.splash || 0) * (1 + 0.12 * l),
      chain: d.chain || 0,
      chainRange: (d.chainRange || 0) * (1 + 0.1 * l),
      // 百分比 / 处决伤害随等级提升（幅度远小于普通伤害倍率，避免百分比失控）
      pct: d.pct ? { normal: d.pct.normal * (1 + 0.35 * l), elite: d.pct.elite * (1 + 0.35 * l), boss: d.pct.boss * (1 + 0.35 * l) } : null,
      exec: d.exec ? { elite: d.exec.elite * (1 + 0.25 * l), boss: d.exec.boss * (1 + 0.25 * l) } : null,
      trigger: (d.trigger || 0) * (1 + 0.08 * l),
      arm: (d.arm || 0) * (1 - 0.12 * l),
      burnDps: (d.burnDps || 0) * TIER.stat[l],
      burnDur: d.burnDur || 0,
      corrodeDmg: (d.corrodeDmg || 0) * TIER.stat[l],
      armorShred: (d.armorShred || 0) * (1 + 0.25 * l),
      poisonDps: (d.poisonDps || 0) * TIER.stat[l],
      poisonDur: d.poisonDur || 0,
    };
    if (this.type === 'shield') this.pool = Math.min(this.stats.shield, this.pool + (this.stats.shield - oldShield));
  }
  get sellValue() { return Math.round(this.invested * 0.7); }
  get upgradeCost() { return this.lvl < this.maxLvl ? upgradeCost(this.def, this.lvl) : null; }
  inRange(e, slack = 0) { return dist(this.cx, this.cy, e.x, e.y) <= this.stats.range + e.r + slack; }
  inRangePt(x, y) { return dist(this.cx, this.cy, x, y) <= this.stats.range; }

  update(dt, game) {
    this.anim += dt;
    this.flash = Math.max(0, this.flash - dt * 5);
    this.recoil = Math.max(0, this.recoil - dt * 5);
    if (this.beam) { this.beam.t += dt; if (this.beam.t >= this.beam.dur) this.beam = null; }
    if (this.type === 'laser') this.firing = false;
    const s = this.stats;
    if (this.type === 'wall') return;
    if (this.def.trap) { this.updateTrap(dt, game); return; }
    if (this.def.field) { this.updateField(dt, game); return; }
    // 手动建筑（处决者）：不自动索敌，只计冷却；选中且就绪时炮口跟随鼠标
    if (this.def.manual) {
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (game.selected === this && game.mouse.inside && this.cooldown <= 0 && this.inRangePt(game.mouse.x, game.mouse.y)) {
        this.angle = rotateTowards(this.angle, Math.atan2(game.mouse.y - this.cy, game.mouse.x - this.cx), 12 * dt);
      }
      return;
    }

    if (this.type === 'cryo') {
      const near = game.queryEnemiesRadius(this.cx, this.cy, s.range + 20);
      for (let i = 0; i < near.length; i++) {
        const e = near[i];
        if (e.dead || !this.inRange(e)) continue;
        if (e.immune.slow) e.blockFx(game, 'slow', '免疫减速', 3);
        else e.slowAcc += s.slow;
      }
      if (Math.random() < dt * 3 && game.particles.length < 320) {
        const a = rand(TAU), r = rand(s.range);
        game.particles.push({ x: this.cx + Math.cos(a) * r, y: this.cy + Math.sin(a) * r, vx: rand(-8, 8), vy: rand(8, 20), life: 0.9, max: 0.9, size: 1.6, color: COLORS.ice, type: 'snow' });
      }
      return;
    }
    if (this.type === 'shield') {
      this.regenDelay = Math.max(0, this.regenDelay - dt);
      if (this.regenDelay <= 0 && this.pool < s.shield) this.pool = Math.min(s.shield, this.pool + s.regen * dt);
      return;
    }
    if (this.type === 'repair') {
      for (const t of game.towers) {
        if (t === this || t.dead || t.hp >= t.maxHp) continue;
        if (dist(t.cx, t.cy, this.cx, this.cy) <= s.range + 20) {
          t.hp = Math.min(t.maxHp, t.hp + s.heal * dt);
          if (Math.random() < dt * 2 && game.particles.length < 320) game.particles.push({ x: t.cx + rand(-12, 12), y: t.cy + rand(-8, 8), vx: 0, vy: -28, life: 0.6, max: 0.6, size: 5, color: COLORS.teal, type: 'heal' });
        }
      }
      const h = game.hero;
      if (h.alive && h.hp < h.maxHp && dist(h.x, h.y, this.cx, this.cy) <= s.range + HERO.r) {
        h.hp = Math.min(h.maxHp, h.hp + s.heroHeal * dt);
        if (Math.random() < dt * 2 && game.particles.length < 320) game.particles.push({ x: h.x + rand(-10, 10), y: h.y - 10, vx: 0, vy: -30, life: 0.6, max: 0.6, size: 5, color: COLORS.teal, type: 'heal' });
      }
      return;
    }
    if (this.type === 'emp' || this.type === 'graviton') {
      this.cooldown -= dt;
      if (this.cooldown <= 0) {
        const near = game.queryEnemiesRadius(this.cx, this.cy, s.range + 28);
        const list = [];
        for (let i = 0; i < near.length; i++) {
          const e = near[i];
          if (!e.dead && this.inRange(e)) list.push(e);
        }
        if (list.length) { this.cooldown = 1 / s.rate; this.pulse(game, list); }
      }
      return;
    }

    this.cooldown -= dt;
    if (this.target && (this.target.dead || !this.inRange(this.target, this.type === 'laser' ? 30 : 0))) {
      this.target = null; this.ramp = 1;
    }
    // 优先级塔（裂解光束）每帧重新索敌，保证精英与 Boss 一进入射程就被锁定
    if (!this.target || this.def.priority) this.target = game.findTarget(this.cx, this.cy, s.range, TARGET_MODE[this.type] || 'first');
    if (!this.target) {
      if (this.type === 'laser') { this.wasFiring = false; this.ramp = Math.max(1, this.ramp - dt * 2); }
      return;
    }
    const desired = Math.atan2(this.target.y - this.cy, this.target.x - this.cx);
    this.angle = rotateTowards(this.angle, desired, (this.type === 'laser' ? 18 : 12) * dt);
    if (this.type === 'laser') { this.updateLaser(dt, game); return; }
    if (this.cooldown <= 0 && Math.abs(angleDiff(this.angle, desired)) < 0.6) {
      this.cooldown = 1 / s.rate;
      this.fire(game);
    }
  }

  updateLaser(dt, game) {
    if (!this.wasFiring) { this.wasFiring = true; SFX.play('laser'); this.ramp = 1; }
    if (this.target !== this.lastTarget) { this.lastTarget = this.target; this.ramp = 1; }
    this.ramp = Math.min(2.2, this.ramp + dt * 0.5);
    this.target.takeDamage(this.stats.dmg * this.ramp * dt, game, { ignoreArmor: true });
    this.firing = true;
    // 单塔只维护 1 条实时激光束，彻底杜绝高刷 ×2 倍速下每座激光堆叠 5 条重复光束
    const bx1 = this.cx + Math.cos(this.angle) * 14, by1 = this.cy + Math.sin(this.angle) * 14;
    if (!this.beam) {
      this.beam = { x1: bx1, y1: by1, x2: this.target.x, y2: this.target.y, t: 0, dur: 0.09, color: this.def.color, w: 1.5 + this.ramp };
    } else {
      this.beam.x1 = bx1; this.beam.y1 = by1;
      this.beam.x2 = this.target.x; this.beam.y2 = this.target.y;
      this.beam.t = 0; this.beam.w = 1.5 + this.ramp;
    }
    if (Math.random() < dt * 12) game.spawnBurst(this.target.x, this.target.y, this.def.color, 1, 90, 0.22, 2);
  }

  fire(game) {
    const s = this.stats, a = this.angle;
    if (this.type === 'pulse') {
      game.projectiles.push(new Projectile('pulse', this.cx + Math.cos(a) * 16, this.cy + Math.sin(a) * 16, a, {
        speed: 560, dmg: s.dmg, target: this.target, turn: 14, color: this.def.color, r: 4, life: 1.5,
      }));
      game.particles.push({ x: this.cx + Math.cos(a) * 18, y: this.cy + Math.sin(a) * 18, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, life: 0.1, max: 0.1, size: 7, color: this.def.color, type: 'flash' });
      this.recoil = 1;
      SFX.play('tshoot');
    } else if (this.type === 'missile') {
      const tubes = [[-7, -7], [7, -7], [-7, 7], [7, 7]];
      const tb = tubes[this.tube % 4];
      game.projectiles.push(new Projectile('missile', this.cx + tb[0], this.cy + tb[1], a - 0.7 + (this.tube % 2) * 1.4, {
        speed: 130, dmg: s.dmg, target: this.target, turn: 5, color: this.def.color, splash: s.splash, life: 4, r: 5,
      }));
      this.tube++;
      this.recoil = 1;
      SFX.play('missile');
    } else if (this.type === 'tesla') {
      const chain = [this.target];
      let cur = this.target, dmg = s.dmg;
      for (let i = 1; i < s.chain; i++) {
        let best = null, bd2 = s.chainRange * s.chainRange;
        const near = game.queryEnemiesRadius(cur.x, cur.y, s.chainRange);
        for (let j = 0; j < near.length; j++) {
          const e = near[j];
          if (e.dead || chain.includes(e)) continue;
          const dx = e.x - cur.x, dy = e.y - cur.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bd2) { bd2 = d2; best = e; }
        }
        if (!best) break;
        chain.push(best); cur = best;
      }
      const pts = [{ x: this.cx, y: this.cy - 10 }];
      for (const e of chain) { pts.push({ x: e.x, y: e.y }); e.takeDamage(dmg, game); dmg *= 0.7; }
      if (game.arcs.length < 40) game.arcs.push({ pts, t: 0, dur: 0.16, color: this.def.color });
      this.recoil = 1;
      SFX.play('tesla');
    } else if (this.type === 'rift') {
      game.projectiles.push(new Projectile('pulse', this.cx + Math.cos(a) * 16, this.cy + Math.sin(a) * 16, a, {
        speed: 460, dmg: 0, target: this.target, turn: 12, color: this.def.color, r: 5, life: 1.6, pct: s.pct,
      }));
      SFX.play('rift');
    }
  }

  // 陷阱：聚变炸弹倒计时引爆；脉冲地雷布设完毕后被地面敌人触发
  updateTrap(dt, game) {
    const s = this.stats;
    if (this.fuse > 0) {
      this.fuse -= dt;
      if (this.fuse <= 0) game.detonateTrap(this, false);
      return;
    }
    if (!this.armed) {
      this.arm -= dt;
      if (this.arm <= 0) {
        this.armed = true;
        game.rings.push({ x: this.cx, y: this.cy, r0: 4, r1: s.trigger + 8, t: 0, dur: 0.4, color: this.def.color, width: 2 });
        SFX.play('arm');
      }
      return;
    }
    const near = game.queryEnemiesRadius(this.cx, this.cy, s.trigger + 30);
    for (let i = 0; i < near.length; i++) {
      const e = near[i];
      if (e.dead || e.fly) continue;
      if (dist(this.cx, this.cy, e.x, e.y) <= s.trigger + e.r) { game.detonateTrap(this, true); return; }
    }
  }

  // 地面元素区域（熔岩池 / 腐蚀沼泽 / 剧毒孢子丛）：怪物可自由踩过，飞行单位不受影响
  updateField(dt, game) {
    const s = this.stats, r = s.range;
    const near = game.queryEnemiesRadius(this.cx, this.cy, r + 24);
    for (let i = 0; i < near.length; i++) {
      const e = near[i];
      if (e.dead || e.fly) continue;
      if (dist(this.cx, this.cy, e.x, e.y) > r + e.r * 0.6) continue;
      if (!e.immune.slow && s.slow > 0) e.slowAcc += s.slow;
      else if (e.immune.slow && s.slow > 0) e.blockFx(game, 'slow', '免疫减速', 3.5);
      if (this.type === 'lava') {
        const mult = e.poison > 0 ? 1.3 : 1; // 毒火反应：中毒目标受熔岩伤害 +30%
        e._fieldBuf += s.dmg * mult * dt;
        e.burn = Math.max(e.burn, s.burnDur);
        e.burnDps = Math.max(e.burnDps, s.burnDps);
      } else if (this.type === 'mire') {
        e._fieldBuf += s.corrodeDmg * dt;
        e.corrode = Math.max(e.corrode, 2);
        e.armorShred = Math.max(e.corrode > 0 ? e.armorShred : 0, s.armorShred);
      } else if (this.type === 'spore') {
        e.poison = Math.max(e.poison, s.poisonDur);
        e.poisonDps = Math.max(e.poisonDps, s.poisonDps);
      }
    }
    // 环境粒子：熔岩火星 / 酸雾气泡 / 孢子微粒（控制数量上限）
    if (game.particles.length < 320 && Math.random() < dt * 4.5) {
      const a = rand(TAU), rr = rand(r * 0.85);
      const px = this.cx + Math.cos(a) * rr, py = this.cy + Math.sin(a) * rr;
      if (this.type === 'lava') {
        game.particles.push({ x: px, y: py, vx: rand(-10, 10), vy: rand(-35, -18), life: 0.8, max: 0.8, size: rand(3, 5), color: '#ffb347', type: 'spark' });
      } else {
        game.particles.push({ x: px, y: py, vx: rand(-6, 6), vy: rand(-18, -8), life: 1.1, max: 1.1, size: rand(2.5, 4.5), color: this.type === 'mire' ? '#3ddc97' : '#c6ff5e', type: 'snow' });
      }
    }
  }

  pulse(game, list) {
    const s = this.stats;
    if (this.type === 'emp') {
      for (const e of list) {
        e.takeDamage(s.dmg, game);
        e.stun = Math.max(e.stun, s.stun * (1 - e.stunRes));
        if (e.immune.stun) e.blockFx(game, 'stun', '免疫眩晕');
        game.spawnBurst(e.x, e.y, this.def.color, 3, 80, 0.3, 2);
      }
      game.rings.push({ x: this.cx, y: this.cy, r0: 12, r1: s.range, t: 0, dur: 0.45, color: this.def.color, width: 3 });
      SFX.play('emp');
    } else {
      for (const e of list) {
        e.takeDamage(s.dmg, game);
        if (e.immune.pull) e.blockFx(game, 'pull', '免疫拉扯');
        else e.pull = { cx: this.cx, cy: this.cy, t: 0.35, vel: (s.pull / 0.35) * (1 - e.pullRes) };
      }
      game.rings.push({ x: this.cx, y: this.cy, r0: s.range, r1: 14, t: 0, dur: 0.4, color: this.def.color, width: 3 });
      SFX.play('gravity');
    }
  }

  takeDamage(amount, game) {
    if (this.dead || amount <= 0) return;
    const left = game.absorbShield(this.cx, this.cy, amount, this, 20);
    if (left > 0) {
      this.hp -= left;
      this.flash = 1;
      if (this.hp <= 0) { this.dead = true; game.onTowerDestroyed(this); }
    }
  }
}

// ============================ 弹道 ============================
// kind: 'bolt'（英雄，直线）| 'pulse'（炮塔，追踪）| 'missile'（导弹，范围爆炸）
class Projectile {
  constructor(kind, x, y, angle, o = {}) {
    this.kind = kind; this.x = x; this.y = y; this.a = angle;
    this.speed = o.speed || 500; this.dmg = o.dmg || 0;
    this.target = o.target || null; this.turn = o.turn || 0;
    this.color = o.color || COLORS.cyan; this.r = o.r || 4;
    this.life = o.life || 2; this.splash = o.splash || 0;
    this.dead = false; this.ignoreArmor = !!o.ignoreArmor;
    this.pct = o.pct || null; // 裂解光束：命中时按最大生命百分比结算
    this.smokeT = 0; this.travel = 0;
  }
  update(dt, game) {
    this.life -= dt;
    if (this.target && this.turn) {
      if (this.target.dead) this.target = null;
      else this.a = rotateTowards(this.a, Math.atan2(this.target.y - this.y, this.target.x - this.x), this.turn * dt);
    }
    if (this.kind === 'missile') {
      this.speed = Math.min(430, this.speed + 520 * dt);
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.025;
        game.particles.push({ x: this.x, y: this.y, vx: rand(-15, 15), vy: rand(-15, 15), life: 0.45, max: 0.45, size: 4, color: '#8a93a8', type: 'smoke' });
      }
    }
    const ox = this.x, oy = this.y;
    const nx = ox + Math.cos(this.a) * this.speed * dt, ny = oy + Math.sin(this.a) * this.speed * dt;
    this.travel += this.speed * dt;
    const outside = nx < -40 || ny < -40 || nx > VIEW_W + 40 || ny > VIEW_H + 40;

    // 命中检测（空间网格粗筛 + 线段 vs 圆，避免高速穿透与全量扫描）
    let hitEnemy = null;
    const near = game.queryEnemiesRect(ox, oy, nx, ny, this.r + 28);
    for (let i = 0; i < near.length; i++) {
      const e = near[i];
      if (e.dead) continue;
      if (segDist(e.x, e.y, ox, oy, nx, ny) <= e.r + this.r) { hitEnemy = e; break; }
    }

    if (this.kind === 'missile') {
      const armed = this.travel > 36;
      if ((hitEnemy && armed) || (this.target && !this.target.dead && dist(nx, ny, this.target.x, this.target.y) < this.target.r + 8)) {
        this.explode(game, hitEnemy ? hitEnemy.x : nx, hitEnemy ? hitEnemy.y : ny);
        return;
      }
      if (this.life <= 0 || outside) { this.explode(game, nx, ny); return; }
    } else {
      if (hitEnemy) {
        if (this.pct) {
          const p = pctFor(hitEnemy, this.pct);
          hitEnemy.takePct(p, game);
          game.addFloat(nx, ny - 8, `-${(p * 100).toFixed(1)}%`, this.color, 11);
        } else {
          hitEnemy.takeDamage(this.dmg, game, { ignoreArmor: this.ignoreArmor });
        }
        game.spawnBurst(nx, ny, this.color, 3, 90, 0.25, 2);
        this.dead = true;
        return;
      }
      if (this.life <= 0 || outside) { this.dead = true; return; }
    }
    this.x = nx; this.y = ny;
  }
  explode(game, x, y) {
    this.dead = true;
    const R = this.splash || 50;
    for (const e of game.enemies) {
      if (e.dead) continue;
      const d = dist(x, y, e.x, e.y);
      if (d <= R + e.r) e.takeDamage(this.dmg * (1 - 0.5 * clamp(d / R, 0, 1)), game);
    }
    game.spawnExplosion(x, y, R, this.color);
    game.shake(4);
    SFX.play('explode');
  }
}

// ============================ 英雄 ============================
class Hero {
  constructor(game) {
    this.level = 1;
    this.maxLevel = game.isEndless || game.isStress ? HERO.endlessMaxLevel : HERO.maxLevel;
    this.maxHp = HERO.hp; this.hp = this.maxHp;
    this.alive = true; this.respawnT = 0;
    this.fireCd = 0; this.dashCd = 0; this.novaCd = 0;
    this.dashT = 0; this.dashDir = { x: 1, y: 0 };
    this.invuln = 1.5; this.sinceHit = 99; this.flash = 0; this.recoil = 0;
    this.aim = 0; this.moving = false; this.moveDir = { x: 0, y: -1 };
    this.autoTarget = null;
    this.ghostT = 0; this.trailT = 0;
    this.recalc();
    const p = game.heroSpawn();
    this.x = p.x; this.y = p.y;
  }
  recalc() {
    const l = this.level - 1;
    this.dmg = HERO.dmg * Math.pow(1.45, l);
    this.rate = HERO.rate * Math.pow(1.12, l);
    this.speed = HERO.speed * Math.pow(1.06, l);
    this.novaDmg = HERO.novaDmg * Math.pow(1.4, l);
    const newMax = HERO.hp + 30 * l;
    const diff = newMax - this.maxHp;
    this.maxHp = newMax;
    if (diff > 0) this.hp = Math.min(this.maxHp, this.hp + diff);
  }
  // 无尽模式中英雄可继续升级，费用按 1.6 倍递增
  get upgradeCost() {
    if (this.level >= this.maxLevel) return null;
    const i = this.level - 1;
    return i < HERO.upgradeCost.length ? HERO.upgradeCost[i] : Math.round((HERO.upgradeCost[2] * Math.pow(1.6, i - 2)) / 10) * 10;
  }

  // 智能自瞄：利用空间网格在射程内挑选最优先目标
  findAutoTarget(game) {
    let best = null, bestScore = Infinity;
    const R = HERO.autoAimRange;
    const list = game.queryEnemiesRadius(this.x, this.y, R);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.dead) continue;
      const d = dist(this.x, this.y, e.x, e.y) - e.r;
      if (d > R) continue;
      let score = d;
      if (e.chasing) score -= 80;
      if (e.type === 'bomber' && d < 185) score -= 60;
      if (e.type === 'hunter' && d < 200) score -= 40;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  update(dt, game) {
    this.flash = Math.max(0, this.flash - dt * 5);
    this.recoil = Math.max(0, this.recoil - dt * 10);
    if (!this.alive) {
      this.autoTarget = null;
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn(game);
      return;
    }
    this.fireCd -= dt; this.dashCd -= dt; this.novaCd -= dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.sinceHit += dt;

    const k = game.keys;
    let mx = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
    let my = (k['s'] || k['arrowdown'] ? 1 : 0) - (k['w'] || k['arrowup'] ? 1 : 0);
    const len = Math.hypot(mx, my);
    if (len > 0) { mx /= len; my /= len; this.moveDir = { x: mx, y: my }; }
    this.moving = len > 0;

    // 冲刺
    if (game.consume('dash') && this.dashCd <= 0) {
      this.dashDir = len > 0 ? { x: mx, y: my } : { x: Math.cos(this.aim), y: Math.sin(this.aim) };
      this.dashT = HERO.dashDur;
      this.dashCd = HERO.dashCd;
      this.invuln = Math.max(this.invuln, HERO.dashDur + 0.12);
      SFX.play('dash');
    }
    if (this.dashT > 0) {
      this.dashT -= dt;
      const sp = HERO.dashDist / HERO.dashDur;
      this.move(game, this.dashDir.x * sp * dt, this.dashDir.y * sp * dt);
      this.ghostT -= dt;
      if (this.ghostT <= 0) { this.ghostT = 0.022; game.particles.push({ x: this.x, y: this.y, vx: 0, vy: 0, life: 0.3, max: 0.3, size: 13, color: COLORS.cyan, type: 'ghost' }); }
    } else if (len > 0) {
      this.move(game, mx * this.speed * dt, my * this.speed * dt);
      this.trailT -= dt;
      if (this.trailT <= 0) {
        this.trailT = 0.03;
        game.particles.push({ x: this.x - mx * 12, y: this.y - my * 12, vx: -mx * 60 + rand(-15, 15), vy: -my * 60 + rand(-15, 15), life: 0.3, max: 0.3, size: 2.4, color: COLORS.cyan, type: 'spark' });
      }
    }

    // 瞄准与射击：按住左键手动瞄准优先；未按左键（或建造中）且开启自瞄时自动锁敌开火
    const manualShoot = game.mouse.down && !game.buildType;
    this.autoTarget = null;
    if (manualShoot) {
      this.aim = Math.atan2(game.mouse.y - this.y, game.mouse.x - this.x);
      if (this.fireCd <= 0) {
        this.fireCd = 1 / this.rate;
        this.fire(game);
      }
    } else if (game.autoFire) {
      const tgt = this.findAutoTarget(game);
      this.autoTarget = tgt;
      if (tgt) {
        const desired = Math.atan2(tgt.y - this.y, tgt.x - this.x);
        this.aim = rotateTowards(this.aim, desired, 18 * dt);
        if (this.fireCd <= 0) {
          this.fireCd = 1 / this.rate;
          this.fire(game);
        }
      } else if (this.moving) {
        this.aim = rotateTowards(this.aim, Math.atan2(this.moveDir.y, this.moveDir.x), 10 * dt);
      }
    } else {
      this.aim = Math.atan2(game.mouse.y - this.y, game.mouse.x - this.x);
    }
    // 新星脉冲
    if (game.consume('nova') && this.novaCd <= 0) this.nova(game);

    // 脱战回复
    if (this.sinceHit > HERO.regenDelay) this.hp = Math.min(this.maxHp, this.hp + HERO.regen * dt);
  }

  // 与建筑 / 废墟 / 核心碰撞的移动
  move(game, dx, dy) {
    const r = HERO.r * 0.7;
    const ok = (x, y) => !game.circleBlocked(x, y, r);
    const nx = this.x + dx, ny = this.y + dy;
    if (ok(nx, ny)) { this.x = nx; this.y = ny; }
    else if (ok(nx, this.y)) this.x = nx;
    else if (ok(this.x, ny)) this.y = ny;
    this.x = clamp(this.x, HERO.r, VIEW_W - HERO.r);
    this.y = clamp(this.y, HERO.r, VIEW_H - HERO.r);
  }

  fire(game) {
    const a = this.aim + rand(-0.035, 0.035);
    game.projectiles.push(new Projectile('bolt', this.x + Math.cos(a) * 17, this.y + Math.sin(a) * 17, a, {
      speed: HERO.boltSpeed, dmg: this.dmg, color: COLORS.cyan, r: 4, life: HERO.boltLife,
    }));
    game.particles.push({ x: this.x + Math.cos(a) * 19, y: this.y + Math.sin(a) * 19, vx: 0, vy: 0, life: 0.08, max: 0.08, size: 9, color: COLORS.cyan, type: 'flash' });
    this.recoil = 1;
    SFX.play('shoot');
  }

  nova(game) {
    this.novaCd = HERO.novaCd;
    const R = HERO.novaR;
    for (const e of game.enemies) {
      if (e.dead) continue;
      const d = dist(this.x, this.y, e.x, e.y);
      if (d > R + e.r) continue;
      e.takeDamage(this.novaDmg, game);
      e.stun = Math.max(e.stun, 0.45 * (1 - e.stunRes));
      if (e.immune.pull) e.blockFx(game, 'pull', '免疫击退');
      else e.pull = { cx: this.x, cy: this.y, t: 0.25, vel: -(HERO.novaPush / 0.25) };
    }
    game.rings.push({ x: this.x, y: this.y, r0: 12, r1: R, t: 0, dur: 0.38, color: COLORS.cyan, width: 5 });
    game.rings.push({ x: this.x, y: this.y, r0: 4, r1: R * 0.7, t: 0, dur: 0.25, color: COLORS.white, width: 2 });
    game.spawnBurst(this.x, this.y, COLORS.cyan, 26, 320, 0.5, 3);
    game.shake(6);
    SFX.play('nova');
  }

  takeDamage(d, game) {
    if (!this.alive || this.invuln > 0) return;
    this.hp -= d;
    this.sinceHit = 0;
    this.flash = 1;
    game.shake(3);
    game.spawnBurst(this.x, this.y, COLORS.red, 6, 140, 0.35, 2.5);
    SFX.play('hurt');
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.respawnT = HERO.respawn;
      game.mouse.down = false;
      game.spawnExplosion(this.x, this.y, 50, COLORS.cyan);
      game.addFloat(this.x, this.y - 20, '英雄阵亡', COLORS.red, 14);
      game.stats.deaths++;
      SFX.play('heroDown');
    }
  }

  respawn(game) {
    const p = game.heroSpawn();
    this.x = p.x; this.y = p.y;
    this.hp = this.maxHp;
    this.alive = true;
    this.invuln = 2;
    this.dashT = 0;
    game.rings.push({ x: this.x, y: this.y, r0: 4, r1: 50, t: 0, dur: 0.5, color: COLORS.cyan, width: 3 });
  }
}
