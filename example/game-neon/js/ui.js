'use strict';

// ===================== DOM 界面 =====================
const UI = {
  game: null, el: {}, panelSig: '', screen: null, subReturn: 'menu', _resetArmed: false, _dropArmed: false,
  // 建筑属性设置页状态
  _tuningSel: 'rift', _tnIo: false, _tnResetArmed: false, _tnImportText: '', _tnImportMsg: null, _hkRecording: null,
  // 怪物属性设置页状态
  _monsterSel: 'growth', _mnResetArmed: false,

  init(game) {
    this.game = game;
    const $ = id => document.getElementById(id);
    const ids = ['hud-level-name', 'hud-level-sub', 'core-fill', 'core-shield-fill', 'core-text', 'wave-text', 'enemy-text',
      'threat-stat', 'threat-text', 'energy-text', 'btn-next-wave', 'btn-speed', 'btn-pause', 'btn-sound', 'btn-menu', 'fps-meter', 'fps-game', 'fps-screen', 'hero-hud', 'hero-hp-fill',
      'hero-hp-text', 'hero-level-text', 'hero-dead', 'respawn-text', 'skill-dash', 'skill-nova', 'btn-autofire', 'hero-portrait', 'tower-panel',
      'boss-banner', 'boss-icon', 'boss-count', 'boss-name', 'boss-hp-num',
      'boss-bar-under', 'boss-bar-lag', 'boss-bar-cur', 'boss-bar-flash', 'boss-bars-badge', 'boss-bars-num',
      'toast-wrap', 'overlay', 'build-slots', 'build-bar', 'btn-hero-upgrade', 'btn-repair'];
    for (const id of ids) this.el[id] = $(id);
    this._bossIconT = 0;
    this._bossLastBars = 0;
    this._bossTierSig = '';
    this._stageEl = $('stage');
    this._btnNextHtml = '';
    this._btnRepHtml = '';
    this._btnHeroUpHtml = '';
    this.el.toasts = this.el['toast-wrap'];
    this.el.slots = this.el['build-slots'];
    this.el.panel = this.el['tower-panel'];
    this.el.overlay = this.el['overlay'];
    this.el.btnNext = this.el['btn-next-wave'];
    this.el.btnHeroUp = this.el['btn-hero-upgrade'];
    this.el.heroHp = this.el['hero-hp-fill'];
    this.el.heroDead = this.el['hero-dead'];
    this.el.portrait = this.el['hero-portrait'];

    this.el.btnNext.addEventListener('click', () => game.callNextWave());
    this.el['btn-repair'].addEventListener('click', () => game.repairCore());
    this.el['btn-speed'].addEventListener('click', () => { game.toggleSpeed(); game._scriptSpeed = game.speed; });
    this.el['btn-pause'].addEventListener('click', () => game.togglePause());
    this.el['btn-menu'].addEventListener('click', () => game.toMenu());
    this.el['btn-sound'].addEventListener('click', () => { SFX.setAll(!(SFX.soundOn || SFX.musicOn)); this.updateButtons(game); });
    this.el.btnHeroUp.addEventListener('click', () => game.upgradeHero());
    this.el['btn-autofire'].addEventListener('click', () => { SFX.play('click'); game.toggleAutoFire(); });

    const unlock = () => SFX.init();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  },

  text(id, v) {
    const el = this.el[id];
    if (el && el.textContent !== String(v)) el.textContent = v;
  },

  // ---------- 关卡 UI ----------
  setupLevel(game) {
    const L = game.level;
    document.getElementById('hud-top').classList.remove('hidden');
    this.text('hud-level-name', `${L.sub} · ${L.name}`);
    const best = game.progress.bestEndless || 0;
    this.text('hud-level-sub', game.isStress
      ? `核心 ${L.coreHP} · ${L.portals.length} 处裂隙 · 压力测试`
      : game.isEndless
      ? `核心 ${L.coreHP} · ${L.portals.length} 裂隙 · 最佳 ${best ? `第 ${best} 波` : '—'}`
      : `核心 ${L.coreHP} · ${L.portals.length} 处裂隙 · ${L.waves.length} 波`);
    this.buildSlots(game);
    // “威胁”读数仅无尽模式显示（敌人强化倍率）
    this.el['threat-stat'].classList.toggle('hidden', !game.isEndless);
    this.el['hero-hud'].classList.remove('hidden');
    this.el.panel.classList.add('hidden');
    this.el['build-bar'].classList.remove('hidden');
    game.renderer.drawHeroIcon(this.el.portrait);
    this.panelSig = '';
    this.updateAutoFireBtn(game);
    this.update(game);
    this.updateButtons(game);
  },

  updateAutoFireBtn(game) {
    const b = this.el['btn-autofire'];
    if (!b) return;
    b.classList.toggle('on', game.autoFire);
    b.classList.toggle('off', !game.autoFire);
    b.classList.toggle('ready', game.autoFire);
    const n = b.querySelector('.name');
    if (n) n.textContent = game.autoFire ? '自瞄开' : '自瞄关';
  },

  buildSlots(game) {
    const wrap = this.el.slots;
    wrap.innerHTML = '';
    const list = game.level.towers.filter(t => TowerTuning.isEnabled(t));
    const hotkeys = computeBuildKeys(list, TowerTuning.hotkeys, game.level.towers);
    list.forEach((type) => {
      const d = TOWERS[type];
      const key = (hotkeys[type] || '').toUpperCase();
      const s = document.createElement('div');
      s.className = 'slot';
      s.dataset.type = type;
      const tag = d.once ? '<span class="tag">一次性</span>' : d.field ? '<span class="tag tag-field">地面</span>' : d.manual ? '<span class="tag tag-manual">手动</span>' : '';
      s.title = `${d.name}（${CAT_NAMES[d.cat]} · 快捷键 ${key}${d.once ? ' · 一次性' : ''}${d.field ? ' · 地面' : ''}${d.manual ? ' · 手动' : ''}）：${towerDesc(type)}`;
      s.innerHTML = `<span class="cat-stripe" style="background:${CAT_COLORS[d.cat]}"></span><span class="hotkey">${key}</span>${tag}<img src="${game.renderer.iconDataURL(type)}" width="40" height="40" alt="" draggable="false" /><span class="name">${d.name}</span><span class="cost">${d.cost}</span>`;
      s.addEventListener('click', () => game.setBuildType(game.buildType === type ? null : type));
      wrap.appendChild(s);
    });
  },

  updateBuildBar(game) {
    for (const s of this.el.slots.children) s.classList.toggle('selected', game.buildType === s.dataset.type);
  },

  updateButtons(game) {
    const btn = this.el['btn-speed'];
    btn.textContent = `速度 ×${game.speed}`;
    btn.title = `当前 ${game.speed} 倍速 · 点击或按 F 切换 ×1 / ×2 / ×5 / ×10`;
    btn.classList.toggle('active', game.speed > 1);
    this.el['btn-pause'].textContent = game.state === 'paused' ? '继续' : '暂停';
    this.el['btn-sound'].textContent = '声音';
    this.el['btn-sound'].classList.toggle('off', !SFX.soundOn && !SFX.musicOn);
  },

  // ---------- 每帧 HUD ----------
  update(game) {
    if (!game.level) return;
    const L = game.level, h = game.hero;
    this.text('energy-text', Math.floor(game.energy));
    this.text('wave-text', game.isStress ? '压力测试' : game.isEndless ? (game.waveIdx ? `第 ${game.waveIdx} 波` : '准备阶段') : `${Math.min(game.waveIdx, L.waves.length)} / ${L.waves.length}`);
    this.text('enemy-text', game.enemies.length);
    if (game.isEndless) {
      const th = game.endlessThreat(game.waveState === 'combat' ? game.waveIdx : game.waveIdx + 1);
      this.text('threat-text', `血×${th.hp.toFixed(1)} 速+${Math.round((th.speed - 1) * 100)}% 攻×${th.atk.toFixed(1)} 核×${th.coreAtk.toFixed(2)}`);
    }
    this.text('core-text', `${Math.ceil(game.coreHp)} / ${game.coreMax}`);
    const ratio = clamp(game.coreHp / game.coreMax, 0, 1);
    this.el['core-fill'].style.transform = `scaleX(${ratio})`;
    if (this._coreTier !== (ratio > 0.5 ? 2 : ratio > 0.25 ? 1 : 0)) {
      this._coreTier = ratio > 0.5 ? 2 : ratio > 0.25 ? 1 : 0;
      this.el['core-fill'].style.background = this._coreTier === 2 ? 'linear-gradient(90deg,#19e3ff,#39ffa0)' : this._coreTier === 1 ? 'linear-gradient(90deg,#ffb347,#ffe74a)' : 'linear-gradient(90deg,#ff3b6b,#ff4fd8)';
    }
    this.el['core-shield-fill'].style.transform = `scaleX(${clamp(game.coreShieldTotal() / game.coreMax, 0, 1)})`;

    this.el.heroHp.style.transform = `scaleX(${clamp(h.hp / h.maxHp, 0, 1)})`;
    this.text('hero-hp-text', `${Math.ceil(h.hp)} / ${h.maxHp}`);
    this.text('hero-level-text', `英雄 Lv.${h.level}`);
    this.el.heroDead.classList.toggle('hidden', h.alive);
    if (!h.alive) this.text('respawn-text', Math.ceil(h.respawnT));
    this.cd('skill-dash', h.dashCd, HERO.dashCd);
    this.cd('skill-nova', h.novaCd, HERO.novaCd);

    const prep = game.waveState === 'prep' && game.state === 'playing';
    const btn = this.el.btnNext;
    btn.disabled = !prep;
    btn.classList.toggle('pulse', prep);
    let nextHtml;
    if (game.isStress) nextHtml = '压力测试 · 持续出怪';
    else if (!game.hasNextWave()) nextHtml = '最终波进行中';
    else if (prep) nextHtml = `提前来袭 <b>+${Math.round(game.prepTimer * 2)}</b> 能量 · <span>${Math.ceil(game.prepTimer)}</span>s`;
    else nextHtml = game.isEndless ? `第 ${game.waveIdx} 波进行中` : '下一波准备中…';
    if (this._btnNextHtml !== nextHtml) {
      this._btnNextHtml = nextHtml;
      btn.innerHTML = nextHtml;
      if (game.isStress) {
        btn.title = `压力测试：${game.stressTowerCount} 座 5 级建筑 · 敌人持续补充至 ${game.level.enemyTarget} 个 · 核心 ${game.level.coreHP} 完整度`;
      } else {
        let tip = game.hasNextWave() ? `下一波：${game.waveTitle(game.waveIdx)}\n${game.waveSummary(game.waveAt(game.waveIdx))}` : '已是最后一波';
        if (game.hasNextWave()) {
          const brief = game.eliteBrief(game.waveIdx);
          if (brief) {
            const names = Object.keys(brief.affixes).map(a => `${ELITE_AFFIXES[a].name} ×${brief.affixes[a]}`).join('、');
            tip += `\n精英 ×${brief.count}：${names}`;
          }
          if (game.isEndless) tip += `\n敌人强化：${game.threatLabel()}`;
        }
        btn.title = tip;
      }
    }

    // 无尽模式：修复核心按钮（仅内容变化时写 DOM，杜绝 10Hz 无意义重排）
    const rep = this.el['btn-repair'];
    rep.classList.toggle('hidden', !game.isEndless);
    if (game.isEndless) {
      const rc = game.repairCost();
      rep.disabled = game.state !== 'playing' || game.coreHp >= game.coreMax || game.energy < rc;
      const repHtml = `修复 +${ENDLESS.repairHp} <span class="cost">${rc}</span>`;
      if (this._btnRepHtml !== repHtml) {
        this._btnRepHtml = repHtml;
        rep.innerHTML = repHtml;
        rep.title = `修复核心：恢复 ${ENDLESS.repairHp} 点完整度，消耗 ${rc} 能量 (R)`;
      }
    }

    const cost = h.upgradeCost;
    this.el.btnHeroUp.disabled = cost === null || game.energy < cost || game.state !== 'playing';
    const heroUpHtml = cost === null
      ? '英雄已满级'
      : `升级英雄 Lv.${h.level} → ${h.level + 1} <span class="cost">${cost}</span><span class="key">H</span>`;
    if (this._btnHeroUpHtml !== heroUpHtml) {
      this._btnHeroUpHtml = heroUpHtml;
      this.el.btnHeroUp.innerHTML = heroUpHtml;
    }

    for (const s of this.el.slots.children) {
      s.classList.toggle('unaffordable', game.energy < TOWERS[s.dataset.type].cost);
    }
    this.updateTowerPanel(game, false);

    // 游戏帧率与屏幕刷新率
    if (game.perf && this.el['fps-game']) {
      const fps = game.perf.gameFps;
      const hz = game.perf.screenHz;
      this.text('fps-game', fps > 0 ? `${fps} FPS` : '--');
      this.text('fps-screen', hz > 0 ? `${hz}Hz` : '--');
      this.el['fps-meter'].classList.toggle('warn', fps > 0 && fps < 50 && fps >= 30);
      this.el['fps-meter'].classList.toggle('bad', fps > 0 && fps < 30);
    }
  },

  cd(id, cd, max) {
    const el = this.el[id];
    const mask = el.querySelector('.cd-mask');
    mask.style.transform = `scaleY(${clamp(cd / max, 0, 1)})`;
    el.classList.toggle('ready', cd <= 0);
  },

  // ---------- 建筑面板 ----------
  updateTowerPanel(game, force) {
    const t = game.selected, p = this.el.panel;
    if (!t || t.dead) { p.classList.add('hidden'); this.panelSig = ''; return; }
    p.classList.remove('hidden');
    const s = t.stats, cost = t.upgradeCost;
    const trapT = t.def.trap ? Math.ceil((t.fuse + (t.armed ? 0 : t.arm)) * 10) : 0;
    const sig = `${t.type}|${t.lvl}|${Math.ceil(t.hp)}|${cost}|${game.energy >= (cost || 0)}|${Math.round(t.pool || 0)}|${trapT}|${t.def.manual ? Math.ceil(t.cooldown) : ''}`;
    if (!force && sig === this.panelSig) return;
    this.panelSig = sig;
    const f1 = v => v.toFixed(1);
    const rows = [];
    const capRow = ['精英 / 泰坦伤害上限', `${Math.round(t.def.eliteCap * 100)}% / ${Math.round(t.def.bossCap * 100)}% 最大生命`];
    switch (t.type) {
      case 'pulse': rows.push(['伤害', f1(s.dmg)], ['射速', `${f1(s.rate)}/s`], ['每秒伤害', f1(s.dmg * s.rate)]); break;
      case 'tesla': rows.push(['伤害', f1(s.dmg)], ['跳跃目标', `${s.chain} 个`], ['射速', `${f1(s.rate)}/s`]); break;
      case 'laser': rows.push(['每秒伤害', `${f1(s.dmg)} → ${f1(s.dmg * 2.2)}`], ['特性', '无视护甲']); break;
      case 'missile': rows.push(['伤害', f1(s.dmg)], ['爆炸半径', Math.round(s.splash)], ['射速', `${f1(s.rate)}/s`]); break;
      case 'cryo': rows.push(['减速', `${Math.round(s.slow * 100)}%`], ['叠加', '可叠加至 80%']); break;
      case 'emp': rows.push(['眩晕', `${f1(s.stun)}s`], ['间隔', `${f1(1 / s.rate)}s`]); break;
      case 'graviton': rows.push(['拉扯距离', `${Math.round(s.pull)}px`], ['伤害', f1(s.dmg)]); break;
      case 'shield': rows.push(['护盾总量', Math.round(s.shield)], ['当前护盾', Math.round(t.pool)], ['再生', `${f1(s.regen)}/s`]); break;
      case 'repair': rows.push(['修复建筑', `${f1(s.heal)}/s`], ['治疗英雄', `${f1(s.heroHeal)}/s`]); break;
      case 'wall': rows.push(['作用', '阻挡怪物路线']); break;
      case 'rift': rows.push(['每次伤害（最大生命）', `普通 ${(s.pct.normal * 100).toFixed(1)}%`], ['精英 / 泰坦', `${(s.pct.elite * 100).toFixed(1)}% / ${(s.pct.boss * 100).toFixed(1)}%`], ['间隔', `${f1(1 / s.rate)}s`], ['特性', '真实伤害 · 优先精英与泰坦']); break;
      case 'execute': rows.push(['普通敌人', '落点内直接秒杀'], ['精英 / 泰坦', `${fmtTuning(s.exec.elite, 'pct')} / ${fmtTuning(s.exec.boss, 'pct')} 最大生命`], ['落点半径', Math.round(s.blast)], ['冷却', t.cooldown > 0 ? `充能中 ${f1(t.cooldown)}s / 共 ${f1(s.cd)}s` : `就绪 · 每 ${f1(s.cd)}s 一次`], ['操作', '左键点击射程内位置'], ['特性', '真实伤害 · 打空不消耗冷却']); break;
      case 'bomb': rows.push(['引爆倒计时', `${f1(Math.max(0, t.fuse))}s`], ['伤害', `${Math.round(s.dmg)}（真实伤害）`], ['命中', '地面与飞行'], capRow); break;
      case 'mine': rows.push([t.armed ? '状态' : '布设倒计时', t.armed ? '已武装' : `${f1(Math.max(0, t.arm))}s`], ['伤害', `${Math.round(s.dmg)}（真实伤害）`], ['触发', '地面敌人踩中'], capRow); break;
      case 'lava': rows.push(['踩踏伤害', `${f1(s.dmg)}/s`], ['灼烧', `${f1(s.burnDps)}/s × ${f1(s.burnDur)}s`], ['减速', `${Math.round(s.slow * 100)}%`], ['影响半径', Math.round(s.range)]); break;
      case 'mire': rows.push(['减速', `${Math.round(s.slow * 100)}%`], ['腐蚀伤害', `${f1(s.corrodeDmg)}/s`], ['护甲削减', Math.round(s.armorShred)], ['影响半径', Math.round(s.range)]); break;
      case 'spore': rows.push(['中毒伤害', `${f1(s.poisonDps)}/s`], ['中毒持续', `${f1(s.poisonDur)}s`], ['缠绕减速', `${Math.round(s.slow * 100)}%`], ['影响半径', Math.round(s.range)]); break;
      default: break;
    }
    if (s.range && !t.def.field) rows.push([t.def.trap ? '爆炸半径' : '范围', Math.round(s.range)]);
    if (t.def.field) rows.push(['地形特性', '不挡路 · 怪物可踩过 · 不被攻击']);
    rows.push(['耐久', `${Math.ceil(t.hp)} / ${t.maxHp}`]);
    if (t.def.once) rows.push(['使用次数', '一次性 · 引爆后消失']);
    p.innerHTML = `
      <div class="tp-head"><span class="tp-cat" style="color:${CAT_COLORS[t.def.cat]}">${CAT_NAMES[t.def.cat]}</span><span class="tp-name">${t.def.name}</span><span class="tp-lvl">Lv.${t.lvl}</span></div>
      <div class="tp-desc">${towerDesc(t.type)}</div>
      <div class="tp-stats">${rows.map(r => `<div><span>${r[0]}</span><b>${r[1]}</b></div>`).join('')}</div>
      <div class="tp-actions">
        <button class="btn" data-tp="upgrade" ${cost === null || game.energy < cost ? 'disabled' : ''}>${cost === null ? '已满级' : `升级 ${cost}`} <span class="key">U</span></button>
        <button class="btn btn-sell" data-tp="sell">出售 +${t.sellValue} <span class="key">X</span></button>
      </div>`;
    p.querySelector('[data-tp="upgrade"]').onclick = () => game.upgradeSelected();
    p.querySelector('[data-tp="sell"]').onclick = () => game.sellSelected();
  },

  // ---------- 提示 ----------
  toast(msg, kind = 'info') {
    const wrap = this.el.toasts;
    const d = document.createElement('div');
    d.className = `toast ${kind}`;
    d.textContent = msg;
    wrap.appendChild(d);
    while (wrap.children.length > 3) wrap.removeChild(wrap.firstChild);
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 400); }, 1800);
  },

  _fmtNum(n) {
    const s = String(Math.round(n));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  },

  // ---------- DNF 风格多管 Boss 血条横幅 ----------
  updateBossBanner(game, now) {
    const el = this.el['boss-banner'];
    if (!el) return;
    const stage = this._stageEl || (this._stageEl = document.getElementById('stage'));
    if (game.state !== 'playing' && game.state !== 'paused') {
      el.classList.add('hidden');
      el.classList.remove('leaving');
      if (stage) stage.classList.remove('has-boss');
      game.hasLiveBoss = false;
      game.bossTarget = null;
      this._bossTierSig = '';
      return;
    }

    const bosses = [];
    for (let i = 0; i < game.enemies.length; i++) {
      const e = game.enemies[i];
      if (!e.dead && e.type === 'boss') bosses.push(e);
    }
    if (bosses.length === 0) {
      if (game.hasLiveBoss) {
        game.hasLiveBoss = false;
        game.bossTarget = null;
        game.bossFadeT = 0.42;
        el.classList.add('leaving');
        this.text('boss-name', '泰坦已歼灭');
        this.el['boss-bar-cur'].style.transform = 'scaleX(0)';
        this.el['boss-bar-lag'].style.transform = 'scaleX(0)';
        this.text('boss-hp-num', '0');
        this.text('boss-bars-num', '0');
        this._bossTierSig = '';
      } else if (game.bossFadeT > 0) {
        game.bossFadeT -= 0.016;
        if (game.bossFadeT <= 0) {
          el.classList.add('hidden');
          el.classList.remove('leaving');
          if (stage) stage.classList.remove('has-boss');
        }
      }
      return;
    }

    // 优先持续锁定当前泰坦直到阵亡，否则选取血量最高的泰坦
    let b = game.bossTarget && !game.bossTarget.dead ? game.bossTarget : null;
    if (!b) {
      b = bosses[0];
      for (let i = 1; i < bosses.length; i++) if (bosses[i].hp > b.hp) b = bosses[i];
      game.bossTarget = b;
    }

    const wasHidden = el.classList.contains('hidden') || el.classList.contains('leaving');
    if (wasHidden) {
      el.classList.remove('hidden', 'leaving');
    }
    if (!game.hasLiveBoss) game.hasLiveBoss = true;
    if (stage && !stage.classList.contains('has-boss')) stage.classList.add('has-boss');

    // 计算多管血条（DNF 彩虹叠层）
    const unit = BOSS_BAR_UNIT;
    const hp = Math.max(0, b.hp);
    const lagHp = Math.max(hp, b.lagHp || hp);
    const exact = hp / unit;
    const barsLeft = Math.max(1, Math.ceil(exact));
    let curFill = exact % 1;
    if (curFill === 0 && hp > 0) curFill = 1;

    const lagExact = lagHp / unit;
    const lagBars = Math.ceil(lagExact);
    let lagFill = lagBars === barsLeft ? (lagExact % 1 || (lagHp > 0 ? 1 : 0)) : 1;
    if (lagFill < curFill) lagFill = curFill;

    const palette = BOSS_BAR_COLORS;
    const curPair = palette[(barsLeft - 1) % palette.length];
    const nextPair = barsLeft > 1 ? palette[(barsLeft - 2) % palette.length] : null;
    const tierSig = `${barsLeft}|${wasHidden ? 1 : 0}`;
    const tierChanged = this._bossTierSig !== tierSig;
    if (tierChanged) {
      this._bossTierSig = tierSig;
      this.el['boss-bar-under'].style.background = nextPair
        ? `linear-gradient(90deg, ${nextPair[0]}, ${nextPair[1]})`
        : 'rgba(12, 4, 16, .9)';
      this.el['boss-bar-cur'].style.background = `linear-gradient(90deg, ${curPair[0]}, ${curPair[1]})`;
      this.el['boss-bars-badge'].style.borderColor = curPair[0];
      this.el['boss-bars-badge'].style.color = curPair[1];
    }
    // 血条宽度写入限流到 ~25Hz，避免每帧对 2K 全屏合成层做 style/layout 失效
    if (tierChanged || now - (this._bossBarT || 0) >= 0.04) {
      this._bossBarT = now;
      this.el['boss-bar-cur'].style.transform = `scaleX(${clamp(curFill, 0, 1).toFixed(4)})`;
      this.el['boss-bar-lag'].style.transform = `scaleX(${clamp(lagFill, 0, 1).toFixed(4)})`;
      const maxStr = this._bossMaxStr !== undefined && this._bossMaxVal === b.maxHp
        ? this._bossMaxStr
        : (this._bossMaxVal = b.maxHp, this._bossMaxStr = this._fmtNum(b.maxHp));
      this.text('boss-hp-num', `${this._fmtNum(hp)} / ${maxStr}`);
    }

    // 破管闪光与 ×N 弹跳
    if (this._bossLastBars && barsLeft < this._bossLastBars) {
      const fl = this.el['boss-bar-flash'];
      const bd = this.el['boss-bars-badge'];
      fl.classList.remove('pop'); bd.classList.remove('pop');
      void fl.offsetWidth;
      fl.classList.add('pop'); bd.classList.add('pop');
    }
    this._bossLastBars = barsLeft;

    this.text('boss-bars-num', barsLeft);
    this.text('boss-name', '深渊泰坦 · TITAN');

    const cntEl = this.el['boss-count'];
    cntEl.classList.toggle('hidden', bosses.length <= 1);
    if (bosses.length > 1) this.text('boss-count', `×${bosses.length}`);

    if (wasHidden || now - this._bossIconT > 0.12) {
      this._bossIconT = now;
      game.renderer.drawBossIcon(this.el['boss-icon'], now);
    }
  },

  // ---------- 全屏界面 ----------
  hideOverlay() {
    this.el.overlay.classList.add('hidden');
    this.screen = null;
  },

  showMenu(game) {
    document.getElementById('hud-top').classList.add('hidden');
    this.el['hero-hud'].classList.add('hidden');
    this.el.panel.classList.add('hidden');
    this.el['build-bar'].classList.add('hidden');
    this.el['boss-banner'].classList.add('hidden');
    this.el['threat-stat'].classList.add('hidden');
    const stage = document.getElementById('stage');
    if (stage) stage.classList.remove('has-boss');
    game.hasLiveBoss = false;
    game.bossTarget = null;
    this.showScreen('menu', game);
  },

  showScreen(name, game) {
    this.screen = name;
    this._resetArmed = false;
    this._dropArmed = false;
    this._tnResetArmed = false;
    this._mnResetArmed = false;
    this._hkRecording = null;
    const o = this.el.overlay;
    o.classList.remove('hidden');
    if (name === 'menu') o.innerHTML = this.menuHtml(game);
    else if (name === 'pause') o.innerHTML = this.pauseHtml(game);
    else if (name === 'victory') o.innerHTML = this.victoryHtml(game);
    else if (name === 'defeat') o.innerHTML = this.defeatHtml(game);
    else if (name === 'help') o.innerHTML = this.helpHtml(game);
    else if (name === 'tuning') o.innerHTML = this.tuningHtml(game);
    else if (name === 'monster') o.innerHTML = this.monsterHtml(game);
    o.querySelectorAll('[data-act]').forEach(b => {
      b.addEventListener('click', () => this.act(b.dataset.act, b.dataset.arg, game));
    });
    if (name === 'pause') {
      const slider = o.querySelector('#pc-shake-slider');
      const valEl = o.querySelector('#pc-shake-val');
      if (slider && valEl) {
        slider.addEventListener('input', () => {
          const v = parseFloat(slider.value);
          game.setShakeMaxRate(v);
          valEl.textContent = this.shakeLabelText(game.shakeMaxRate);
          o.querySelectorAll('[data-act="shakeRate"]').forEach(c => {
            c.classList.toggle('active', Math.abs(parseFloat(c.dataset.arg) - game.shakeMaxRate) < 0.05);
          });
        });
      }
    }
    if (name === 'help') o.querySelector('[data-act="back"]').focus();
    if (name === 'tuning' || name === 'monster') this.bindTuning(o, game);
  },

  // ---------- 建筑属性设置 ----------
  tuningHtml(game) {
    const isTier = this._tuningSel === 'tier', isHotkeys = this._tuningSel === 'hotkeys';
    const sel = isTier || isHotkeys || TOWER_DEFAULTS[this._tuningSel] ? this._tuningSel : TOWER_ORDER[0];
    const changed = TowerTuning.changedCount(), tierN = Object.keys(TowerTuning.tierOverrides).length;
    const hkChanged = Object.keys(TowerTuning.disabled).length + Object.keys(TowerTuning.hotkeys).length;
    const nav = `
      <div class="tn-cat" style="color:var(--amber)">全局</div>
      <div class="tn-item ${isHotkeys ? 'active' : ''} ${hkChanged ? 'changed' : ''}" data-act="tuningSelect" data-arg="hotkeys">
        <span class="tn-tier-ico">⌨</span><span>启用与快捷键</span>${hkChanged ? `<b>${hkChanged}</b>` : ''}</div>
      <div class="tn-item ${isTier ? 'active' : ''} ${tierN ? 'changed' : ''}" data-act="tuningSelect" data-arg="tier">
        <span class="tn-tier-ico">×</span><span>升级倍率</span>${tierN ? `<b>${tierN}</b>` : ''}</div>` +
      ['attack', 'control', 'defense'].map(cat => `
      <div class="tn-cat" style="color:${CAT_COLORS[cat]}">${CAT_NAMES[cat]}</div>
      ${TOWER_ORDER.filter(t => TOWERS[t].cat === cat).map(t => {
        const n = TowerTuning.overrides[t] ? Object.keys(TowerTuning.overrides[t]).length : 0;
        return `<div class="tn-item ${t === sel ? 'active' : ''} ${n ? 'changed' : ''}" data-act="tuningSelect" data-arg="${t}">
          <canvas width="40" height="40" data-icon="${t}"></canvas><span>${TOWERS[t].name}</span>${n ? `<b>${n}</b>` : ''}</div>`;
      }).join('')}`).join('');
    return `<div class="screen tuning-screen">
      <div class="tn-head">
        <div>
          <h2 class="screen-title">建筑属性设置</h2>
          <p class="tn-lead">修改立即生效，并自动保存在本浏览器（只保存与默认值不同的项）。调好后在「导入 / 导出」中导出 JSON，即可发给开发者或分享给他人测试。</p>
        </div>
        <div class="tn-head-actions">
          <span class="tn-summary" id="tn-summary">${changed ? `已修改 ${changed} 项` : '全部为默认值'}</span>
          <button type="button" class="btn ${this._tnIo ? 'btn-primary' : ''}" data-act="tuningIo">导入 / 导出</button>
          <button type="button" class="btn btn-danger" data-act="tuningResetAll" ${changed ? '' : 'disabled'}>恢复全部默认</button>
        </div>
      </div>
      ${this._tnIo ? this.tuningIoHtml() : ''}
      <div class="tn-body">
        <nav class="tn-nav">${nav}</nav>
        ${isHotkeys ? this.tuningHotkeysHtml(game) : isTier ? this.tuningTierHtml() : this.tuningTowerHtml(sel)}
      </div>
      <div class="screen-actions"><button class="btn btn-primary" data-act="tuningBack">返回</button></div>
    </div>`;
  },

  tuningTowerHtml(sel) {
    const d = TOWERS[sel];
    const fields = TowerTuning.fields(sel).map(key => {
      const f = TUNING_FIELDS[key], cur = TowerTuning.get(sel, key), ch = TowerTuning.isChanged(sel, key);
      const shown = f.pct ? +(cur * 100).toFixed(2) : cur;
      const defShown = f.pct ? +(TowerTuning.def(sel, key) * 100).toFixed(2) : TowerTuning.def(sel, key);
      return `<div class="tn-field ${ch ? 'changed' : ''}">
        <span class="tn-label">${f.label}${f.unit ? `<i>${f.unit}</i>` : ''}</span>
        <input type="number" min="0" step="${f.step || (f.pct ? 0.1 : 1)}" value="${shown}" data-tn-input="${sel}|${key}" />
        <span class="tn-def">默认 ${defShown}</span>
        <button type="button" class="tn-reset" data-act="tuningResetField" data-arg="${sel}|${key}" ${ch ? '' : 'disabled'} title="恢复默认值">↺</button>
      </div>`;
    }).join('');
    return `<section class="tn-form">
      <div class="tn-form-head">
        <canvas width="40" height="40" data-icon="${sel}"></canvas>
        <div class="tn-form-title"><span class="tp-cat" style="color:${CAT_COLORS[d.cat]}">${CAT_NAMES[d.cat]}</span><b>${d.name}</b></div>
        <button type="button" class="btn" data-act="tuningResetTower" data-arg="${sel}" ${TowerTuning.overrides[sel] ? '' : 'disabled'}>重置本建筑</button>
      </div>
      <div class="tn-desc" id="tn-desc">${towerDesc(sel)}</div>
      <div class="tn-fields">${fields}</div>
      <p class="tn-note">以上为 1 级数值；升级后的数值按左侧「全局 · 升级倍率」换算（战役最高 3 级，无尽模式最高 5 级）。</p>
    </section>`;
  },

  tuningTierHtml() {
    const n = Object.keys(TowerTuning.tierOverrides).length;
    const groups = Object.keys(TIER_GROUPS).map(g => {
      const cells = [2, 3, 4, 5].map(L => {
        const key = `${g}.${L}`, cur = TowerTuning.tierGet(key), def = TowerTuning.tierDef(key), ch = TowerTuning.tierChanged(key);
        return `<div class="tn-tier-cell ${ch ? 'changed' : ''}">
          <div class="tn-tier-lab"><span>${g === 'cost' ? `升至 ${L} 级` : `${L} 级`}</span><i>默认 ${def}</i></div>
          <div class="tn-tier-ctl">
            <input type="number" min="0" step="0.05" value="${cur}" data-tn-tier="${key}" />
            <button type="button" class="tn-reset" data-act="tuningResetTierField" data-arg="${key}" ${ch ? '' : 'disabled'} title="恢复默认值">↺</button>
          </div>
        </div>`;
      }).join('');
      return `<div class="tn-tier-group">
        <div class="tn-tier-head"><b>${TIER_GROUPS[g].name}</b><span>${TIER_GROUPS[g].desc}</span></div>
        <div class="tn-tier-grid">${cells}</div>
      </div>`;
    }).join('');
    return `<section class="tn-form">
      <div class="tn-form-head">
        <span class="tn-tier-ico">×</span>
        <div class="tn-form-title"><span class="tp-cat" style="color:var(--amber)">全局</span><b>升级倍率</b></div>
        <button type="button" class="btn" data-act="tuningResetTier" ${n ? '' : 'disabled'}>重置全部倍率</button>
      </div>
      <div class="tn-desc">1 级为基准值，下表为升到 2 ~ 5 级时的属性换算倍率（战役最高 3 级，无尽 / 压力测试最高 5 级）。修改后所有已建建筑、升级费用与提示文字立即按新倍率重算。落点半径、减速、眩晕、爆炸半径、裂解光束 / 处决者的百分比伤害等另有各自的每级小幅加成，不在此表内。</div>
      <div class="tn-tier-list">${groups}</div>
      <p class="tn-note">升级费用 = 建筑当前造价 × 对应「升至 N 级」的倍率（结果取整到 5 的倍数）。</p>
    </section>`;
  },

  // ---------- 启用与快捷键 ----------
  tuningHotkeysHtml(game) {
    const enabledN = TowerTuning.enabledCount(), total = TOWER_ORDER.length;
    const eff = TowerTuning.effectiveHotkeys();
    const rows = TOWER_ORDER.map(type => {
      const d = TOWERS[type], en = TowerTuning.isEnabled(type), inLevel = game && game.level ? game.level.towers.includes(type) : true;
      const defKey = BUILD_KEYS[TOWER_ORDER.indexOf(type)] || '';
      const custom = TowerTuning.hotkeys[type];
      const label = this._hkRecording === type ? '请按键…' : ((eff[type] || '').toUpperCase() || '—');
      return `<div class="tn-hk-row ${en ? '' : 'off'}" data-hk-row="${type}">
        <button type="button" class="tn-switch ${en ? 'on' : ''}" data-act="tuningToggleEnable" data-arg="${type}" role="switch" aria-checked="${en}" title="${en ? '点击禁用此建筑' : '点击启用此建筑'}"><i></i><span>${en ? '启用' : '禁用'}</span></button>
        <canvas width="40" height="40" data-icon="${type}"></canvas>
        <div class="tn-hk-info"><b>${d.name}</b><span>${CAT_NAMES[d.cat]} · 造价 ${d.cost}${inLevel ? '' : ' · 本关未提供'}${d.manual ? ' · 手动武器' : ''}</span></div>
        <div class="tn-hk-key-wrap">
          <button type="button" class="tn-keybtn ${this._hkRecording === type ? 'recording' : ''} ${custom ? 'custom' : ''}" data-act="tuningRecordKey" data-arg="${type}" title="点击后按下新的快捷键（Esc 取消，Backspace 恢复默认）">${label}</button>
          <button type="button" class="tn-reset" data-act="tuningResetKey" data-arg="${type}" ${custom ? '' : 'disabled'} title="恢复默认快捷键（${defKey.toUpperCase()}）">↺</button>
        </div>
      </div>`;
    }).join('');
    return `<section class="tn-form">
      <div class="tn-form-head">
        <span class="tn-tier-ico">⌨</span>
        <div class="tn-form-title"><span class="tp-cat" style="color:var(--amber)">全局</span><b>启用与快捷键</b></div>
        <button type="button" class="btn" data-act="tuningAllEnable" data-arg="1" ${enabledN === total ? 'disabled' : ''}>全部启用</button>
        <button type="button" class="btn" data-act="tuningAllEnable" data-arg="0" ${enabledN === 0 ? 'disabled' : ''}>全部禁用</button>
        <button type="button" class="btn" data-act="tuningResetHotkeys" ${Object.keys(TowerTuning.hotkeys).length ? '' : 'disabled'}>恢复默认键位</button>
      </div>
      <div class="tn-desc" style="margin-bottom:6px">禁用后该建筑不会出现在建造栏中，对应快捷键也不再响应（场上已建好的建筑不受影响），设置立即生效并保存在本地。当前启用 <b style="color:var(--cyan)">${enabledN} / ${total}</b> 种。</div>
      <div class="tn-desc" id="tn-hk-msg" style="margin-top:0;min-height:18px;color:var(--cyan)">点击右侧按键按钮后，直接按下 <b>0-9</b> 或 <b>A-Z</b> 设置快捷键；WASD / Q / E / R / F / P / H / N / U / X 已被其它操作占用不可绑定，同键会自动顶替原占用者。未自定义的按键会在默认序列（1-0、Z C V B）中自动避让。</div>
      <div class="tn-hk-grid">${rows}</div>
      <p class="tn-note">提示：禁用只影响“建造权限”，已放置在地图上的建筑照常攻击、升级或出售；导入 / 导出 JSON 也会一并携带启用状态与快捷键配置。</p>
    </section>`;
  },

  tuningIoHtml() {
    const json = this.esc(JSON.stringify(TowerTuning.exportData(), null, 2));
    const msg = this._tnImportMsg;
    return `<div class="tn-io">
      <div class="tn-io-box">
        <div class="tn-io-head"><b>导出</b><span>含全部建筑完整数值（towers）、全局升级倍率（tier）、启用状态（disabled）与快捷键（hotkeys）以及相对默认值的改动</span></div>
        <div class="tn-io-actions">
          <button type="button" class="btn" data-act="tuningExport">复制到剪贴板</button>
          <button type="button" class="btn" data-act="tuningDownload">下载 .json 文件</button>
          <span class="tn-status" id="tn-export-status"></span>
        </div>
        <textarea class="tn-io-text" id="tn-export" readonly rows="8" spellcheck="false">${json}</textarea>
      </div>
      <div class="tn-io-box">
        <div class="tn-io-head"><b>导入</b><span>粘贴 JSON 或选择文件后应用；导入会替换当前的全部修改</span></div>
        <textarea class="tn-io-text" id="tn-import" rows="5" spellcheck="false" placeholder="粘贴导出的 JSON 内容…">${this.esc(this._tnImportText)}</textarea>
        <div class="tn-io-actions">
          <button type="button" class="btn" data-act="tuningFile">选择文件…</button>
          <button type="button" class="btn btn-primary" data-act="tuningImportApply">应用导入</button>
          <span class="tn-status ${msg && msg.bad ? 'bad' : ''}" id="tn-import-status">${this.esc(msg ? msg.text : '')}</span>
          <input type="file" id="tn-file" accept=".json,application/json" hidden />
        </div>
      </div>
    </div>`;
  },

  // ---------- 怪物属性设置 ----------
  monsterHtml(game) {
    const sel = this._monsterSel === 'growth' || MONSTER_DEFAULTS[this._monsterSel] ? this._monsterSel : 'growth';
    const isGrowth = sel === 'growth';
    const changed = MonsterTuning.changedCount();
    const growthN = Object.keys(MonsterTuning.growth).length;
    const nav = `
      <div class="tn-cat" style="color:var(--amber)">全局</div>
      <div class="tn-item ${isGrowth ? 'active' : ''} ${growthN ? 'changed' : ''}" data-act="monsterSelect" data-arg="growth">
        <span class="tn-tier-ico">∞</span><span>无尽成长曲线</span>${growthN ? `<b>${growthN}</b>` : ''}</div>
      <div class="tn-cat" style="color:var(--red)">怪物</div>
      ${MONSTER_ORDER.map(t => {
        const d = ENEMIES[t];
        if (!d) return '';
        const n = MonsterTuning.overrides[t] ? Object.keys(MonsterTuning.overrides[t]).length : 0;
        return `<div class="tn-item ${t === sel ? 'active' : ''} ${n ? 'changed' : ''}" data-act="monsterSelect" data-arg="${t}">
          <span style="width:10px;height:10px;border-radius:50%;flex:none;background:${d.color};box-shadow:0 0 6px ${d.color}"></span><span>${d.name}</span>${n ? `<b>${n}</b>` : ''}</div>`;
      }).join('')}`;
    return `<div class="screen tuning-screen">
      <div class="tn-head">
        <div>
          <h2 class="screen-title">怪物属性设置</h2>
          <p class="tn-lead">修改立即生效并保存在本浏览器（只保存与默认值不同的项）。怪物属性、寻路方式与无尽成长曲线都会计入版本指纹，机器人 / 进化器会自动切换到对应的新版本策略库。</p>
        </div>
        <div class="tn-head-actions">
          <span class="tn-summary" id="mn-summary">${changed ? `已修改 ${changed} 项` : '全部为默认值'}</span>
          <button type="button" class="btn btn-danger" data-act="monsterResetAll" ${changed ? '' : 'disabled'}>恢复全部默认</button>
        </div>
      </div>
      <div class="tn-body">
        <nav class="tn-nav">${nav}</nav>
        ${isGrowth ? this.monsterGrowthHtml() : this.monsterFormHtml(sel)}
      </div>
      <div class="screen-actions"><button class="btn btn-primary" data-act="monsterBack">返回</button></div>
    </div>`;
  },

  monsterGrowthPreviewHtml() {
    const waves = [20, 40, 60, 80, 100, 150, 200, 300];
    const rows = waves.map(n => {
      const hp = endlessHpMul(n), atk = endlessAtkMul(n, 0), core = endlessCoreAtkMul(n);
      return `<span style="display:inline-block;min-width:156px;margin:2px 10px 2px 0">第 ${n} 波：血×${hp.toFixed(1)} 攻×${atk.toFixed(1)} 核×${core.toFixed(2)}</span>`;
    }).join('');
    return `<b style="color:var(--cyan)">当前曲线预览</b>　${rows}`;
  },

  monsterGrowthHtml() {
    const n = Object.keys(MonsterTuning.growth).length;
    const fields = Object.keys(ENDLESS_FIELDS).map(key => {
      const f = ENDLESS_FIELDS[key], cur = MonsterTuning.growthGet(key), ch = MonsterTuning.growthChanged(key), def = MonsterTuning.growthDef(key);
      return `<div class="tn-field ${ch ? 'changed' : ''}">
        <span class="tn-label">${f.label}${f.unit ? `<i>${f.unit}</i>` : ''}</span>
        <input type="number" min="0" step="${f.step || 1}" value="${cur}" data-mn-growth="${key}" />
        <span class="tn-def">默认 ${def}</span>
        <button type="button" class="tn-reset" data-act="monsterResetGrowthField" data-arg="${key}" ${ch ? '' : 'disabled'} title="恢复默认值">↺</button>
      </div>`;
    }).join('');
    return `<section class="tn-form">
      <div class="tn-form-head">
        <span class="tn-tier-ico">∞</span>
        <div class="tn-form-title"><span class="tp-cat" style="color:var(--amber)">全局</span><b>无尽成长曲线</b></div>
        <button type="button" class="btn" data-act="monsterResetGrowth" ${n ? '' : 'disabled'}>重置曲线</button>
      </div>
      <div class="tn-desc"><b>血量</b>：前「后期缓坡起始波」波沿用原 S 型曲线（初始倍率 → 每波 ×增速 → 封顶「前期血量封顶」），之后接入 Gompertz 缓坡，每波增速缓慢衰减并趋近「最终血量上限」（默认 999×）；<b>攻击</b>：按 (1-e^(-(波数-1)/时间常数))^陡度指数 × 最终上限 攀升，前期极平缓、后期逐渐逼近 999×；<b>漏怪核心伤害</b>使用独立的封顶倍率，避免后期一次漏怪直接秒杀核心。玩家塔伤不随波次成长，因此怪物最终会硬到打不动并输掉对局。</div>
      <div class="tn-fields">${fields}</div>
      <div class="tn-desc" id="mn-growth-preview" style="margin-top:10px">${this.monsterGrowthPreviewHtml()}</div>
      <p class="tn-note">修改曲线会改变所有波次的强度；曲线属于版本指纹的一部分，改动后机器人会自动在新版本下重新进化。</p>
    </section>`;
  },

  monsterFormHtml(sel) {
    const d = ENEMIES[sel], def = MONSTER_DEFAULTS[sel];
    const isFly = !!def.fly;
    const pathMode = MonsterTuning.pathMode(sel);
    const siegeOn = MonsterTuning.isSiege(sel);
    const fields = MonsterTuning.fields(sel).map(key => {
      const f = MONSTER_FIELDS[key], cur = MonsterTuning.get(sel, key), ch = MonsterTuning.isChanged(sel, key);
      const shown = f.pct ? +(cur * 100).toFixed(2) : cur;
      const defShown = f.pct ? +(MonsterTuning.def(sel, key) * 100).toFixed(2) : MonsterTuning.def(sel, key);
      return `<div class="tn-field ${ch ? 'changed' : ''}">
        <span class="tn-label">${f.label}${f.unit ? `<i>${f.unit}</i>` : ''}</span>
        <input type="number" min="0" step="${f.step || (f.pct ? 0.1 : 1)}" value="${shown}" data-mn-input="${sel}|${key}" />
        <span class="tn-def">默认 ${defShown}</span>
        <button type="button" class="tn-reset" data-act="monsterResetField" data-arg="${sel}|${key}" ${ch ? '' : 'disabled'} title="恢复默认值">↺</button>
      </div>`;
    }).join('');
    const isDirect = pathMode === 'direct';
    const pathRow = isFly
      ? `<span class="tn-desc" style="margin:0">飞行单位：无视一切地形与建筑，直接飞向核心（不可改为绕行）</span>`
      : `<button type="button" class="seg-chip ${!isDirect ? 'active' : ''}" data-act="monsterSetPath" data-arg="${sel}|flow">沿流场绕行建筑</button>
         <button type="button" class="seg-chip ${isDirect ? 'active' : ''}" data-act="monsterSetPath" data-arg="${sel}|direct">直冲核心（遇挡路建筑必拆）</button>`;
    const siegeRow = isFly ? '' :
      `<button type="button" class="tn-switch ${siegeOn ? 'on' : ''}" data-act="monsterToggleSiege" data-arg="${sel}" role="switch" aria-checked="${siegeOn}" ${isDirect ? 'disabled style="opacity:.45;cursor:default"' : ''} title="${isDirect ? '直冲型怪物必定拆除挡路建筑' : (siegeOn ? '点击关闭沿途拆建筑' : '点击开启沿途拆建筑')}"><i></i><span>${isDirect ? '直冲必拆挡路建筑' : (siegeOn ? '沿途拆建筑：开' : '沿途拆建筑：关')}</span></button>`;
    return `<section class="tn-form">
      <div class="tn-form-head">
        <span style="width:14px;height:14px;border-radius:50%;flex:none;background:${d.color};box-shadow:0 0 10px ${d.color}"></span>
        <div class="tn-form-title"><span class="tp-cat" style="color:var(--red)">怪物</span><b>${d.name}</b><span style="font-size:12px;color:var(--dim)">${sel}</span></div>
        <button type="button" class="btn" data-act="monsterResetType" data-arg="${sel}" ${MonsterTuning.overrides[sel] ? '' : 'disabled'}>重置本怪物</button>
      </div>
      <div class="tn-desc" style="margin-bottom:6px">
        <b style="color:var(--cyan)">寻路方式</b>　${pathRow}<br>
        <span style="display:inline-block;margin-top:6px"><b style="color:var(--cyan)">沿途拆建筑</b>　${siegeRow}</span>
      </div>
      <div class="tn-desc">绕行：沿寻路流场绕开建筑前进（迷宫可改变其路线），开启「沿途拆建筑」后还会拆掉沿途附近建筑；直冲：忽略建筑沿最短路径直奔核心，被建筑挡住时必定将其拆除。拆建筑伤害 = 拆建筑伤害/秒 × 当前波次攻击倍率。</div>
      <div class="tn-fields">${fields}</div>
      <p class="tn-note">以上为基础数值，实际生成时生命 / 攻击 / 速度还会乘以当前波次的无尽强化倍率；精英与泰坦另有专属倍率。</p>
    </section>`;
  },

  refreshMonsterField(o, type, key) {
    if (type === 'growth') {
      const inp = o.querySelector(`[data-mn-growth="${key}"]`);
      if (!inp) return;
      inp.value = MonsterTuning.growthGet(key);
      inp.closest('.tn-field').classList.toggle('changed', MonsterTuning.growthChanged(key));
      const btn = o.querySelector(`[data-act="monsterResetGrowthField"][data-arg="${key}"]`);
      if (btn) btn.disabled = !MonsterTuning.growthChanged(key);
      const rg = o.querySelector('[data-act="monsterResetGrowth"]');
      if (rg) rg.disabled = Object.keys(MonsterTuning.growth).length === 0;
      const prev = o.querySelector('#mn-growth-preview');
      if (prev) prev.innerHTML = this.monsterGrowthPreviewHtml();
    } else {
      const inp = o.querySelector(`[data-mn-input="${type}|${key}"]`);
      if (!inp) return;
      const f = MONSTER_FIELDS[key], cur = MonsterTuning.get(type, key), ch = MonsterTuning.isChanged(type, key);
      inp.value = f.pct ? +(cur * 100).toFixed(2) : cur;
      inp.closest('.tn-field').classList.toggle('changed', ch);
      const btn = o.querySelector(`[data-act="monsterResetField"][data-arg="${type}|${key}"]`);
      if (btn) btn.disabled = !ch;
      const rt = o.querySelector('[data-act="monsterResetType"]');
      if (rt) rt.disabled = !MonsterTuning.overrides[type];
    }
    this.refreshMonsterMeta(o, type);
  },

  refreshMonsterMeta(o, target) {
    const n = MonsterTuning.changedCount();
    const sum = o.querySelector('#mn-summary');
    if (sum) sum.textContent = n ? `已修改 ${n} 项` : '全部为默认值';
    const resetAll = o.querySelector('[data-act="monsterResetAll"]');
    if (resetAll) resetAll.disabled = n === 0;
    if (!target || target === 'growth') return;
    const item = o.querySelector(`.mn-item-${target}`) || o.querySelector(`.tn-item[data-act="monsterSelect"][data-arg="${target}"]`);
    if (!item) return;
    const c = MonsterTuning.overrides[target] ? Object.keys(MonsterTuning.overrides[target]).length : 0;
    item.classList.toggle('changed', c > 0);
    let b = item.querySelector('b');
    if (c) { if (!b) { b = document.createElement('b'); item.appendChild(b); } b.textContent = c; }
    else if (b) b.remove();
  },

  bindTuning(o, game) {
    o.querySelectorAll('[data-icon]').forEach(c => game.renderer.drawIcon(c, c.dataset.icon));
    // overlay 元素在各次 showScreen 间复用：change / Enter 监听只挂一次，避免重复触发
    if (!this._tuningBound) {
      this._tuningBound = true;
      o.addEventListener('change', e => {
        const tin = e.target.closest('[data-tn-tier]');
        if (tin && o.contains(tin)) {
          const key = tin.dataset.tnTier;
          if (TowerTuning.setTier(key, parseFloat(tin.value))) game.onTuningChanged();
          this.refreshTierField(o, key);
          return;
        }
        const ginp = e.target.closest('[data-mn-growth]');
        if (ginp && o.contains(ginp)) {
          const key = ginp.dataset.mnGrowth;
          if (MonsterTuning.setGrowth(key, parseFloat(ginp.value))) game.onMonsterTuningChanged();
          this.refreshMonsterField(o, 'growth', key);
          return;
        }
        const minp = e.target.closest('[data-mn-input]');
        if (minp && o.contains(minp)) {
          const i = minp.dataset.mnInput.indexOf('|'), type = minp.dataset.mnInput.slice(0, i), key = minp.dataset.mnInput.slice(i + 1);
          if (MonsterTuning.set(type, key, parseFloat(minp.value))) game.onMonsterTuningChanged();
          this.refreshMonsterField(o, type, key);
          return;
        }
        const inp = e.target.closest('[data-tn-input]');
        if (!inp || !o.contains(inp)) return;
        const i = inp.dataset.tnInput.indexOf('|'), type = inp.dataset.tnInput.slice(0, i), key = inp.dataset.tnInput.slice(i + 1);
        const f = TUNING_FIELDS[key], raw = parseFloat(inp.value);
        if (TowerTuning.set(type, key, f.pct ? raw / 100 : raw)) game.onTuningChanged();
        this.refreshTuningField(o, type, key);
        this.refreshTuningMeta(o, type);
      });
      o.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('[data-tn-input],[data-tn-tier],[data-mn-input],[data-mn-growth]')) e.target.blur(); });
    }
    if (!this._hkBound) {
      this._hkBound = true;
      window.addEventListener('keydown', e => {
        if (!this._hkRecording || this.screen !== 'tuning') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const type = this._hkRecording;
        if (e.key === 'Escape') {
          this._hkRecording = null;
          this.showScreen('tuning', game);
          this.setHkMsg('已取消按键录入');
          return;
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          this.finishRecordHotkey(type, null, game);
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) { this.setHkMsg('请直接按单个字母或数字键，不要按住 Ctrl / Alt / Shift 以外的组合键', true); return; }
        const k = e.key.toLowerCase();
        if (!normalizeBuildKey(k)) {
          this.setHkMsg(`「${e.key.length === 1 ? e.key.toUpperCase() : e.key}」不可用：请按单个数字或字母（WASD、Q、E、R、F、P、H、N、U、X 为游戏操作键）`, true);
          return;
        }
        this.finishRecordHotkey(type, k, game);
      }, true);
    }
    const file = o.querySelector('#tn-file');
    if (file) {
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const ta = o.querySelector('#tn-import');
          if (!ta) return;
          ta.value = reader.result;
          this.applyTuningImport(o, game);
        };
        reader.readAsText(f);
      });
    }
  },

  // 单个字段修改后：回写规范化的数值、更新“已修改”标记、重置按钮与说明文字
  refreshTuningField(o, type, key) {
    const inp = o.querySelector(`[data-tn-input="${type}|${key}"]`);
    if (!inp) return;
    const f = TUNING_FIELDS[key], ch = TowerTuning.isChanged(type, key), cur = TowerTuning.get(type, key);
    inp.value = f.pct ? +(cur * 100).toFixed(2) : cur;
    inp.closest('.tn-field').classList.toggle('changed', ch);
    const btn = o.querySelector(`[data-act="tuningResetField"][data-arg="${type}|${key}"]`);
    if (btn) btn.disabled = !ch;
    const desc = o.querySelector('#tn-desc');
    if (desc) desc.textContent = towerDesc(type);
    const resetBtn = o.querySelector('[data-act="tuningResetTower"]');
    if (resetBtn) resetBtn.disabled = !TowerTuning.overrides[type];
  },

  // 单个升级倍率字段修改后：回写规范化的数值、更新“已修改”标记、重置按钮与汇总
  refreshTierField(o, key) {
    const inp = o.querySelector(`[data-tn-tier="${key}"]`);
    if (!inp) return;
    const ch = TowerTuning.tierChanged(key);
    inp.value = TowerTuning.tierGet(key);
    inp.closest('.tn-tier-cell').classList.toggle('changed', ch);
    const btn = o.querySelector(`[data-act="tuningResetTierField"][data-arg="${key}"]`);
    if (btn) btn.disabled = !ch;
    const resetTier = o.querySelector('[data-act="tuningResetTier"]');
    if (resetTier) resetTier.disabled = Object.keys(TowerTuning.tierOverrides).length === 0;
    this.refreshTuningMeta(o, 'tier');
  },

  // 顶部“已修改 N 项”、恢复全部按钮与左侧列表的修改数角标（target 可为建筑 id 或 'tier'）
  refreshTuningMeta(o, target) {
    const n = TowerTuning.changedCount();
    const sum = o.querySelector('#tn-summary');
    if (sum) sum.textContent = n ? `已修改 ${n} 项` : '全部为默认值';
    const resetAll = o.querySelector('[data-act="tuningResetAll"]');
    if (resetAll) resetAll.disabled = n === 0;
    if (!target) return;
    const item = o.querySelector(`.tn-item[data-arg="${target}"]`);
    if (!item) return;
    const c = target === 'tier' ? Object.keys(TowerTuning.tierOverrides).length
      : (TowerTuning.overrides[target] ? Object.keys(TowerTuning.overrides[target]).length : 0);
    item.classList.toggle('changed', c > 0);
    let b = item.querySelector('b');
    if (c) { if (!b) { b = document.createElement('b'); item.appendChild(b); } b.textContent = c; }
    else if (b) b.remove();
  },

  setHkMsg(text, bad) {
    const el = this.el.overlay && this.el.overlay.querySelector('#tn-hk-msg');
    if (el) { el.textContent = text; el.style.color = bad ? 'var(--red)' : 'var(--lime)'; }
  },

  finishRecordHotkey(type, key, game) {
    this._hkRecording = null;
    let msg = '', bad = false;
    if (!key) {
      TowerTuning.setHotkey(type, null);
      msg = `${TOWERS[type].name} 已恢复默认快捷键`;
    } else {
      // 若其它建筑已自定义占用此键，清除对方的自定义占用，避免争抢
      const othersCustom = Object.keys(TowerTuning.hotkeys).find(other => other !== type && TowerTuning.hotkeys[other] === key);
      if (othersCustom) delete TowerTuning.hotkeys[othersCustom];
      TowerTuning.setHotkey(type, key);
      const eff = TowerTuning.effectiveHotkeys();
      msg = `${TOWERS[type].name} 快捷键已设为「${key.toUpperCase()}」${othersCustom ? `（已替换 ${TOWERS[othersCustom].name} 的自定义键）` : ''}`;
    }
    game.onTuningChanged();
    this.showScreen('tuning', game);
    this.setHkMsg(msg, bad);
  },

  applyTuningImport(o, game) {
    const ta = o.querySelector('#tn-import'), st = o.querySelector('#tn-import-status');
    if (!ta || !st) return;
    this._tnImportText = ta.value;
    let data = null;
    try { data = JSON.parse(ta.value); } catch (e) {
      this._tnImportMsg = { text: `JSON 解析失败：${e.message}`, bad: true };
      st.textContent = this._tnImportMsg.text; st.classList.add('bad');
      return;
    }
    const r = TowerTuning.importData(data);
    if (!r) {
      this._tnImportMsg = { text: '无法识别的内容：需要包含 towers / changes / tier / tierChanges 字段的 JSON 对象', bad: true };
      st.textContent = this._tnImportMsg.text; st.classList.add('bad');
      return;
    }
    game.onTuningChanged();
    const parts = [];
    const names = r.towers.map(t => TOWERS[t].name).join('、');
    if (names) parts.push(names);
    if (r.tierCount) parts.push(`全局升级倍率 ${r.tierCount} 项`);
    if (r.disabledCount) parts.push(`禁用建筑 ${r.disabledCount} 种`);
    if (r.hotkeyCount) parts.push(`自定义快捷键 ${r.hotkeyCount} 个`);
    this._tnImportMsg = { text: `已导入 ${r.applied} 项修改：${parts.join('、') || '无（与默认值一致）'}${r.ignored ? ` · 忽略 ${r.ignored} 个无效项` : ''}`, bad: false };
    this.showScreen('tuning', game);
  },

  // 兼容非安全上下文（file:// / 应用内预览）的剪贴板复制
  copyText(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  },

  esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },

  fmtAgo(ts) {
    const sec = Math.max(0, Math.floor((Date.now() - (ts || 0)) / 1000));
    if (sec < 10) return '刚刚';
    if (sec < 60) return `${sec} 秒前`;
    return `${Math.floor(sec / 60)} 分钟前`;
  },

  autoSaveChipsHtml(game) {
    const opts = [[0, '关闭'], [5, '5秒'], [10, '10秒'], [30, '30秒'], [60, '60秒']];
    return opts.map(([sec, label]) =>
      `<button type="button" class="seg-chip ${game.autoSaveSec === sec ? 'active' : ''}" data-act="autoSaveSec" data-arg="${sec}">${label}</button>`
    ).join('');
  },

  shakeChipsHtml(game) {
    const opts = [[0, '关'], [0.5, '0.5/s'], [1, '1/s'], [2, '2/s'], [4, '4/s']];
    return opts.map(([r, label]) =>
      `<button type="button" class="seg-chip ${Math.abs(game.shakeMaxRate - r) < 0.05 ? 'active' : ''}" data-act="shakeRate" data-arg="${r}">${label}</button>`
    ).join('');
  },

  shakeLabelText(r) {
    if (r <= 0) return '已关闭';
    if (r <= 0.6) return `低频 · ${r.toFixed(1)} 次/秒`;
    if (r <= 1.5) return `适中 · ${r.toFixed(1)} 次/秒`;
    return `高频 · ${r.toFixed(1)} 次/秒`;
  },

  act(action, arg, game) {
    SFX.play('click');
    switch (action) {
      case 'start': game.startLevel(arg === 'endless' || arg === 'stress' ? arg : parseInt(arg, 10)); break;
      case 'resumeRun': game.restoreRun(); break;
      case 'dropRun':
        if (!this._dropArmed) {
          this._dropArmed = true;
          const b = this.el.overlay.querySelector('[data-act="dropRun"]');
          if (b) b.textContent = '再点确认放弃';
        } else {
          RunSave.clear();
          this.showScreen('menu', game);
        }
        break;
      case 'saveNow': {
        const ok = game.saveRun(false);
        const st = this.el.overlay.querySelector('.save-status');
        if (st) st.textContent = ok ? `已保存当前进度（${new Date().toLocaleTimeString()}）` : '保存失败';
        break;
      }
      case 'autoSaveSec':
        game.setAutoSaveSec(parseInt(arg, 10));
        this.showScreen(this.screen, game);
        break;
      case 'shakeRate':
        game.setShakeMaxRate(parseFloat(arg));
        this.showScreen(this.screen, game);
        break;
      case 'toggleAutoFire':
        game.toggleAutoFire();
        this.showScreen(this.screen, game);
        break;
      case 'next': game.startLevel(Math.min(LEVELS.length - 1, game.levelIdx + 1)); break;
      case 'restart': game.startLevel(game.levelIdx); break;
      case 'menu': game.toMenu(); break;
      case 'resume': game.togglePause(); break;
      case 'help': this.subReturn = game.state === 'paused' ? 'pause' : 'menu'; this.showScreen('help', game); break;
      case 'back': this.showScreen(this.subReturn, game); break;
      // 建筑属性设置
      case 'tuning': this.subReturn = game.state === 'paused' ? 'pause' : 'menu'; this.showScreen('tuning', game); break;
      case 'tuningBack': this.showScreen(this.subReturn, game); break;
      case 'tuningSelect': this._tuningSel = arg; this.showScreen('tuning', game); break;
      case 'tuningIo': this._tnIo = !this._tnIo; this.showScreen('tuning', game); break;
      case 'tuningToggleEnable':
        TowerTuning.toggleEnabled(arg);
        if (game.buildType === arg && !TowerTuning.isEnabled(arg)) game.setBuildType(null);
        game.onTuningChanged();
        this.showScreen('tuning', game);
        this.setHkMsg(`${TOWERS[arg].name} 已${TowerTuning.isEnabled(arg) ? '启用' : '禁用（场上已建建筑不受影响）'}`);
        break;
      case 'tuningAllEnable':
        TowerTuning.setAllEnabled(arg === '1');
        if (game.buildType && !TowerTuning.isEnabled(game.buildType)) game.setBuildType(null);
        game.onTuningChanged();
        this.showScreen('tuning', game);
        this.setHkMsg(arg === '1' ? '已启用全部建筑' : '已禁用全部建筑（快捷键将不再触发建造）');
        break;
      case 'tuningRecordKey':
        this._hkRecording = this._hkRecording === arg ? null : arg;
        this.showScreen('tuning', game);
        this.setHkMsg(this._hkRecording ? `正在设置「${TOWERS[arg].name}」的快捷键：请按下新按键（Esc 取消，Backspace 恢复默认）` : '已退出按键录入', false);
        break;
      case 'tuningResetKey':
        TowerTuning.setHotkey(arg, null);
        game.onTuningChanged();
        this.showScreen('tuning', game);
        this.setHkMsg(`${TOWERS[arg].name} 已恢复默认快捷键`);
        break;
      case 'tuningResetHotkeys':
        TowerTuning.resetHotkeys();
        game.onTuningChanged();
        this.showScreen('tuning', game);
        this.setHkMsg('已全部恢复默认建造键位');
        break;
      case 'tuningResetTower': TowerTuning.resetTower(arg); game.onTuningChanged(); this.showScreen('tuning', game); break;
      case 'tuningResetTier': TowerTuning.resetTier(); game.onTuningChanged(); this.showScreen('tuning', game); break;
      case 'tuningResetTierField': TowerTuning.resetTierField(arg); game.onTuningChanged(); this.showScreen('tuning', game); break;
      case 'tuningResetField': {
        const i = arg.indexOf('|');
        TowerTuning.resetField(arg.slice(0, i), arg.slice(i + 1));
        game.onTuningChanged();
        this.showScreen('tuning', game);
        break;
      }
      case 'tuningResetAll':
        if (!this._tnResetArmed) {
          this._tnResetArmed = true;
          const b = this.el.overlay.querySelector('[data-act="tuningResetAll"]');
          if (b) b.textContent = '再点确认恢复默认';
        } else { this._tnResetArmed = false; TowerTuning.resetAll(); game.onTuningChanged(); this.showScreen('tuning', game); }
        break;
      case 'tuningExport': {
        const ok = this.copyText(JSON.stringify(TowerTuning.exportData(), null, 2));
        const st = this.el.overlay.querySelector('#tn-export-status');
        if (st) { st.textContent = ok ? '已复制到剪贴板' : '复制失败：请在下方文本框中手动全选复制'; st.classList.toggle('bad', !ok); }
        break;
      }
      case 'tuningDownload': {
        const blob = new Blob([JSON.stringify(TowerTuning.exportData(), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `neon-bastion-towers-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        const st = this.el.overlay.querySelector('#tn-export-status');
        if (st) { st.textContent = '已下载（若浏览器没有响应，请改用「复制到剪贴板」）'; st.classList.remove('bad'); }
        break;
      }
      case 'tuningFile': { const f = this.el.overlay.querySelector('#tn-file'); if (f) f.click(); break; }
      case 'tuningImportApply': this.applyTuningImport(this.el.overlay, game); break;
      // 怪物属性设置
      case 'monster': this.subReturn = game.state === 'paused' ? 'pause' : 'menu'; this.showScreen('monster', game); break;
      case 'monsterBack': this.showScreen(this.subReturn, game); break;
      case 'monsterSelect': this._monsterSel = arg; this.showScreen('monster', game); break;
      case 'monsterSetPath': {
        const i = arg.indexOf('|');
        this._monsterSel = arg.slice(0, i);
        if (MonsterTuning.setPathMode(arg.slice(0, i), arg.slice(i + 1))) game.onMonsterTuningChanged();
        this.showScreen('monster', game);
        break;
      }
      case 'monsterToggleSiege':
        MonsterTuning.toggleSiege(arg);
        game.onMonsterTuningChanged();
        this.showScreen('monster', game);
        break;
      case 'monsterResetType': MonsterTuning.resetType(arg); game.onMonsterTuningChanged(); this.showScreen('monster', game); break;
      case 'monsterResetField': {
        const i = arg.indexOf('|');
        MonsterTuning.resetField(arg.slice(0, i), arg.slice(i + 1));
        game.onMonsterTuningChanged();
        this.showScreen('monster', game);
        break;
      }
      case 'monsterResetGrowthField': MonsterTuning.resetGrowthField(arg); game.onMonsterTuningChanged(); this.showScreen('monster', game); break;
      case 'monsterResetGrowth': MonsterTuning.resetGrowth(); game.onMonsterTuningChanged(); this.showScreen('monster', game); break;
      case 'monsterResetAll':
        if (!this._mnResetArmed) {
          this._mnResetArmed = true;
          const b = this.el.overlay.querySelector('[data-act="monsterResetAll"]');
          if (b) b.textContent = '再点确认恢复默认';
        } else { this._mnResetArmed = false; MonsterTuning.resetAll(); game.onMonsterTuningChanged(); this.showScreen('monster', game); }
        break;
      case 'toggleSound': SFX.toggleSound(); this.showScreen(this.screen, game); this.updateButtons(game); break;
      case 'toggleMusic': SFX.toggleMusic(); this.showScreen(this.screen, game); this.updateButtons(game); break;
      case 'reset':
        if (!this._resetArmed) { this._resetArmed = true; const b = this.el.overlay.querySelector('[data-act="reset"]'); if (b) b.textContent = '再次点击确认清除'; }
        else { Progress.reset(); RunSave.clear(); game.progress = Progress.load(); this.showScreen('menu', game); }
        break;
      default: break;
    }
  },

  // 子页面（玩法说明 / 建筑属性设置 / 怪物属性设置）：Esc 或“返回”回到进入前的界面
  isSubScreen() { return this.screen === 'help' || this.screen === 'tuning' || this.screen === 'monster'; },
  closeSub(game) {
    if (this.isSubScreen()) this.showScreen(this.subReturn, game);
  },

  starsHtml(n) {
    return `<span class="stars">${[1, 2, 3].map(i => `<span class="star ${i <= n ? 'on' : ''}" style="animation-delay:${i * 0.2}s">★</span>`).join('')}</span>`;
  },

  box(label, value) {
    return `<div class="stat-box"><span>${label}</span><b>${value}</b></div>`;
  },

  fmtTime(s) {
    const m = Math.floor(s / 60), r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, '0')}`;
  },

  menuHtml(game) {
    const p = game.progress;
    const run = RunSave.load();
    let resumeHtml = '';
    if (run) {
      const L = run.levelIdx === 'endless' ? ENDLESS : LEVELS[run.levelIdx];
      const waveLabel = run.levelIdx === 'endless'
        ? (run.waveIdx ? `第 ${run.waveIdx} 波` : '准备阶段')
        : `第 ${Math.min(run.waveIdx, L.waves.length)} / ${L.waves.length} 波`;
      resumeHtml = `<div class="resume-card" data-act="resumeRun">
        <span class="rc-badge">继续战斗</span>
        <div class="rc-body">
          <div class="rc-title">${L.sub} · ${L.name}（${waveLabel}）</div>
          <div class="rc-meta">核心 ${Math.ceil(run.coreHp)}/${run.coreMax} · 能量 ${Math.floor(run.energy)} · 炮塔 ${(run.towers || []).length} 座 · ${this.fmtAgo(run.savedAt)}保存</div>
        </div>
        <button type="button" class="rc-drop" data-act="dropRun" onclick="event.stopPropagation()">放弃存档</button>
      </div>`;
    }
    const cards = LEVELS.map((L, i) => {
      const locked = i >= p.unlocked;
      const stars = p.stars[i] || 0;
      return `<div class="level-card ${locked ? 'locked' : ''}" ${locked ? '' : `data-act="start" data-arg="${i}"`}>
        <div class="lv-top"><span class="lv-num">${L.sub}</span><span class="lv-stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span></div>
        <div class="lv-name">${L.name}</div>
        <div class="lv-desc">${L.desc}</div>
        <div class="lv-meta">${L.waves.length} 波 · ${L.portals.length} 处裂隙${locked ? ' · 未解锁' : ''}</div>
      </div>`;
    }).join('');
    return `<div class="screen menu-screen">
      <div class="title-block"><div class="title-sub">TOWER DEFENSE // HERO PROTOCOL</div><h1 class="title">NEON <span>BASTION</span></h1><div class="title-cn">霓虹堡垒</div></div>
      <p class="lead">操控英雄冲锋陷阵，建造防线抵御从四面八方涌来的异形潮。核心完整度归零即告失守。</p>
      ${resumeHtml}
      <div class="levels">${cards}</div>
      <div class="endless-card" data-act="start" data-arg="endless">
        <div class="ec-icon">∞</div>
        <div class="ec-body">
          <div class="lv-top"><span class="lv-num">ENDLESS MODE</span><span class="lv-stars">${p.bestEndless ? `最佳纪录 · 第 ${p.bestEndless} 波` : '尚无纪录'}</span></div>
          <div class="lv-name">无尽回廊</div>
          <div class="lv-desc">八处裂隙同时开启，波次永无止境。敌人血量与攻击随波次提升并最终趋近 999 倍（前期平缓、后期越来越难，怪会硬到打不动）；精英占比随波次持续上升，每 10 波泰坦降临。建筑可升至 5 级、英雄可升至 10 级——看你能在八面来敌中坚持多久。</div>
          <div class="lv-meta">无限波 · 999 倍成长 · 精英递增 · 8 处裂隙</div>
        </div>
      </div>
      <div class="endless-card stress-card" data-act="start" data-arg="stress">
        <div class="ec-icon">⚡</div>
        <div class="ec-body">
          <div class="lv-top"><span class="lv-num">STRESS TEST</span><span class="lv-stars">性能基准 · 不计入存档</span></div>
          <div class="lv-name">压力测试</div>
          <div class="lv-desc">开局自动布置 120 座 5 级建筑，敌人持续补充至 150 个（含精英与泰坦，强化约等于无尽第 51 波）。核心与建筑均拥有 50 万血量，攻击、护盾、扣血照常结算，用于测量高负载下的帧率与渲染压力；不写入存档，返回菜单即可退出。</div>
          <div class="lv-meta">120 座建筑 · 150 个敌人 · 核心/建筑 50 万血 · 8 处裂隙</div>
        </div>
      </div>
      <div class="setting-bar">
        <div class="seg-wrap"><span>自动存档：</span>${this.autoSaveChipsHtml(game)}</div>
        <div class="seg-wrap"><span>抖动上限：</span>${this.shakeChipsHtml(game)}</div>
        <button type="button" class="seg-chip ${game.autoFire ? 'active' : ''}" data-act="toggleAutoFire">智能自瞄：${game.autoFire ? '开' : '关'}</button>
      </div>
      <div class="menu-actions">
        <button class="btn" data-act="help">玩法说明</button>
        <button class="btn" data-act="tuning">建筑属性</button>
        <button class="btn" data-act="monster">怪物属性</button>
        <button class="btn" data-act="toggleSound">音效：${SFX.soundOn ? '开' : '关'}</button>
        <button class="btn" data-act="toggleMusic">音乐：${SFX.musicOn ? '开' : '关'}</button>
        <button class="btn btn-danger" data-act="reset">清除进度</button>
      </div>
      <div class="menu-foot">WASD 移动 · 智能自瞄/左键射击 · 空格冲刺 · E 新星 · Q 切换自瞄 · 1-0 / Z C V B 建造 · 自动存档防误退</div>
    </div>`;
  },

  helpHtml() {
    return `<div class="screen help-screen">
      <h2 class="screen-title">玩法说明</h2>
      <div class="help-grid">
        <section><h3>英雄</h3><ul>
          <li><b>WASD / 方向键</b> 移动，<b>鼠标左键</b> 手动瞄准射击，<b>Q</b> 切换智能自瞄</li>
          <li>开启 <b>智能自瞄</b> 后英雄会自动锁定射程内高威胁敌人开火，建造时也会自动掩护</li>
          <li><b>空格 / Shift</b> 冲刺（期间无敌），<b>E / 右键</b> 新星脉冲击退并眩晕周围敌人</li>
          <li>脱战 3 秒后缓慢回血；阵亡后 6 秒在核心处重构</li>
        </ul></section>
        <section><h3>建造</h3><ul>
          <li>点击底栏建筑或按快捷键（默认数字键 <b>1-0</b>，之后 <b>Z C V B</b>）选择，再点击空地放置（按住 <b>Shift</b> 可连续放置）</li>
          <li><b>右键 / Esc</b> 取消；不能把怪物通往核心的路线全部堵死</li>
          <li>点击已建建筑查看详情：<b>U</b> 升级（战役最高 3 级，无尽模式最高 5 级），<b>X</b> 出售（返还 70%）</li>
          <li><b>H</b> 升级英雄：提升伤害、射速、生命与移速</li>
          <li>主菜单与暂停页的<b>建筑属性 → 启用与快捷键</b>可启用 / 禁用建筑、自定义建造快捷键，数值调参与快捷键均支持导入 / 导出 JSON</li>
        </ul></section>
        <section><h3>特殊建筑</h3><ul>
          <li><b>裂解光束</b>：按最大生命百分比造成真实伤害（普通 ${tv(TOWERS.rift, 'pct.normal|pct')} / 精英 ${tv(TOWERS.rift, 'pct.elite|pct')} / 泰坦 ${tv(TOWERS.rift, 'pct.boss|pct')}），无视护甲，专拆高血量目标</li>
          <li><b>处决者</b>：手动武器——点击选中处决者，再<b>左键点击射程内的位置</b>实施打击，落点范围内的普通敌人直接秒杀，精英与泰坦承受 ${tv(TOWERS.execute, 'exec.elite|pct')} / ${tv(TOWERS.execute, 'exec.boss|pct')} 最大生命伤害；冷却 ${tv(TOWERS.execute, 'cd|int')} 秒（升级缩短），部署后需先充能，打空不消耗冷却</li>
          <li><b>聚变炸弹</b>：部署 ${tv(TOWERS.bomb, 'fuse|num')} 秒后引爆，范围 ${tv(TOWERS.bomb, 'dmg|int')} 真实伤害（含飞行），可直接丢进敌群；精英 / 泰坦最多承受 ${tv(TOWERS.bomb, 'eliteCap|pct')} / ${tv(TOWERS.bomb, 'bossCap|pct')} 最大生命</li>
          <li><b>脉冲地雷</b>：埋设 ${tv(TOWERS.mine, 'arm|int')} 秒后武装，地面敌人踩中即爆（${tv(TOWERS.mine, 'dmg|int')} 伤害），飞行敌人无法触发；炸弹与地雷均为一次性，不占格、不挡路</li>
          <li><b>元素地表（熔岩池 / 腐蚀沼泽 / 剧毒孢子丛）</b>：铺设在地面上，<b>不占格、不挡路、不会被怪物攻击</b>，怪物直接踩在上面持续受创：熔岩灼烧（离开后仍燃烧，且对中毒目标伤害 +30%）、腐蚀沼泽减速削甲（方便重炮集火重甲）、剧毒孢子丛无视护甲持续中毒，离开范围后毒素仍会继续发作</li>
        </ul></section>
        <section><h3>精英敌人</h3><ul>
          <li>带金色光环的强化敌人：生命约 2.6 ~ 3.8 倍、赏金 4 倍，头顶徽记标示其免疫的控制</li>
          <li><b>韧</b> 免疫减速（冷凝力场无效）· <b>霸</b> 免疫眩晕（电磁脉冲 / 新星无效）· <b>锚</b> 免疫拉扯与击退（引力井 / 新星无效）</li>
          <li>后期精英可能同时带有 2 ~ 3 个词条；控制不住时，用裂解光束与处决者的百分比伤害硬拆</li>
        </ul></section>
        <section><h3>波次与存档</h3><ul>
          <li>准备时间结束自动开始下一波；按 <b>N / 回车</b> 可提前召唤并获剩余时间 ×2 能量奖励</li>
          <li><b>自动存档</b>：默认每 <b>10 秒</b> 保存当局完整状态（可在菜单或暂停页调整间隔），返回菜单、刷新或关闭页面也会自动保存，主菜单点击「继续战斗」即可恢复</li>
          <li><b>P</b> 暂停，<b>F</b> 或点击顶栏「速度」按钮切换 ×1 / ×2 / ×5 / ×10 倍速</li>
        </ul></section>
        <section><h3>无尽模式</h3><ul>
          <li>波次无限：敌人<b>血量</b>先按原 S 型曲线成长，约第 40 波后转入缓坡并平滑趋近 <b>999 倍</b>；<b>攻击</b>前期极平缓、后期逐渐逼近 <b>999 倍</b>——怪最终硬到打不动，坚持得越久越难</li>
          <li>漏怪对<b>核心</b>的伤害使用独立封顶倍率（默认最高 4 倍），不会因 999 倍攻击一漏即死，但拖到后期同样扛不住</li>
          <li>移速随波次与当局时间小幅提升（最高约 +147%）；顶栏「威胁」实时显示当前倍率</li>
          <li>自第 8 波起出现精英，<b>精英占比、保底数量与双 / 三词条概率都随波次持续上升</b>（后期大量精英）；每 <b>10</b> 波泰坦降临且数量越来越多</li>
          <li>每波有不同主题（虫群 / 空袭 / 重甲 / 猎杀），悬停“提前来袭”按钮可预览下一波构成与精英词条</li>
          <li>建筑可升到 <b>5 级</b>、英雄可升到 <b>10 级</b>；按 <b>R</b> 可消耗能量修复核心</li>
          <li>系统记录你坚持到的最高波次</li>
        </ul></section>
        <section><h3>战术提示</h3><ul>
          <li><b>地面怪物默认直冲核心</b>：不绕路，被建筑挡住时会停下来拆掉挡路建筑（可在「怪物属性」页把任意怪物改回沿流场绕行，并调整拆建筑伤害与范围）</li>
          <li><b>浮游刺</b> 无视地形与建筑直线飞向核心；<b>猎杀者</b> 与 <b>自爆虫</b> 会穿越迷宫追击英雄</li>
          <li><b>掠夺者</b> 与 <b>泰坦</b> 会摧毁附近建筑，用维修站、护盾以及远离进攻路线的落点保护防线</li>
          <li><b>攻城爆破兽</b>（橙红多刺）进入建筑周围范围后开始倒计时（头顶橙条）：倒计时内<b>持续受到火力攻击</b>（累计受击伤害达到拆引信阈值，或将其击杀）即可拆除/解除引信（绿灯亮起后不再自爆）。拆引信所需伤害随波次提升（第9波110点，每波+30点，最高封顶950点，头顶下方绿色细条显示拆引信进度）；若倒计时归零仍未拆除，会自爆重创周围建筑（护盾可挡、EMP眩晕可暂停倒计时）</li>
          <li>冷凝力场、引力井、电磁脉冲对 Boss 效果显著；聚能激光无视重甲兽的护甲</li>
          <li>成群小怪交给炸弹、地雷与范围塔，精英和泰坦交给裂解光束与处决者</li>
        </ul></section>
      </div>
      <div class="screen-actions"><button class="btn btn-primary" data-act="back">返回</button></div>
    </div>`;
  },

  pauseHtml(game) {
    const sr = game.shakeMaxRate;
    return `<div class="screen small-screen">
      <h2 class="screen-title">已暂停</h2>
      <div class="setting-bar" style="margin-top:6px">
        <div class="seg-wrap"><span>自动存档：</span>${this.autoSaveChipsHtml(game)}</div>
        <button type="button" class="seg-chip ${game.autoFire ? 'active' : ''}" data-act="toggleAutoFire">智能自瞄：${game.autoFire ? '开' : '关'}</button>
      </div>
      <div class="setting-bar" id="pc-shake-bar" style="margin-top:8px">
        <div class="seg-wrap" style="width:100%;justify-content:space-between">
          <span>抖动上限：<b id="pc-shake-val" style="color:var(--cyan)">${this.shakeLabelText(sr)}</b></span>
          <input id="pc-shake-slider" class="pc-slider" type="range" min="0" max="5" step="0.5" value="${sr}" />
        </div>
        <div class="seg-wrap" style="width:100%;justify-content:flex-end"><span>快捷：</span>${this.shakeChipsHtml(game)}</div>
      </div>
      <div class="save-status">${game._lastSaveAt ? `上次保存：${this.fmtAgo(game._lastSaveAt)}` : '尚未保存'}</div>
      <div class="screen-actions column">
        <button class="btn btn-primary" data-act="resume">继续战斗 (P)</button>
        <button class="btn btn-repair" data-act="saveNow">立即保存进度</button>
        <button class="btn" data-act="help">玩法说明</button>
        <button class="btn" data-act="tuning">建筑属性设置</button>
        <button class="btn" data-act="monster">怪物属性设置</button>
        <button class="btn" data-act="restart">重新开始本关</button>
        <button class="btn" data-act="menu">返回关卡选择（已自动存档）</button>
        <div class="row">
          <button class="btn" data-act="toggleSound">音效：${SFX.soundOn ? '开' : '关'}</button>
          <button class="btn" data-act="toggleMusic">音乐：${SFX.musicOn ? '开' : '关'}</button>
        </div>
      </div>
    </div>`;
  },

  victoryHtml(game) {
    const hasNext = game.levelIdx < LEVELS.length - 1;
    return `<div class="screen small-screen result-screen">
      <div class="result-sub">SECTOR CLEARED</div>
      <h2 class="screen-title good">区域已肃清</h2>
      ${this.starsHtml(game.stars)}
      <div class="result-stats">
        ${this.box('关卡', game.level.sub)}${this.box('用时', this.fmtTime(game.time))}${this.box('击杀', game.stats.kills)}
        ${this.box('剩余核心', `${Math.ceil(game.coreHp)} / ${game.coreMax}`)}${this.box('建造', `${game.stats.built} 座`)}${this.box('英雄阵亡', `${game.stats.deaths} 次`)}
      </div>
      <div class="screen-actions">
        ${hasNext ? '<button class="btn btn-primary" data-act="next">下一关</button>' : ''}
        <button class="btn" data-act="restart">重玩本关</button>
        <button class="btn" data-act="menu">返回关卡选择</button>
      </div>
    </div>`;
  },

  defeatHtml(game) {
    if (game.isEndless) {
      const best = game.progress.bestEndless || 0;
      return `<div class="screen small-screen result-screen">
      <div class="result-sub">RUN OVER</div>
      <h2 class="screen-title bad">防线陷落</h2>
      ${game.newRecord ? '<div class="new-record">新纪录</div>' : ''}
      <div class="result-stats">
        ${this.box('坚持波次', `第 ${game.reachedWave} 波`)}${this.box('历史最佳', `第 ${best} 波`)}${this.box('击杀', game.stats.kills)}
        ${this.box('用时', this.fmtTime(game.time))}${this.box('建造', `${game.stats.built} 座`)}${this.box('英雄阵亡', `${game.stats.deaths} 次`)}
      </div>
      <p class="tip">提示：后期敌人移速与攻击大幅提升，精英还会免疫控制。用裂解光束与处决者硬拆精英和泰坦，用炸弹、地雷清理成群小怪，并让英雄集火漏网之鱼。</p>
      <div class="screen-actions">
        <button class="btn btn-primary" data-act="restart">再次挑战</button>
        <button class="btn" data-act="menu">返回关卡选择</button>
      </div>
    </div>`;
    }
    return `<div class="screen small-screen result-screen">
      <div class="result-sub">CORE LOST</div>
      <h2 class="screen-title bad">核心失守</h2>
      <div class="result-stats">
        ${this.box('关卡', game.level.sub)}${this.box('抵达', `第 ${Math.min(game.waveIdx, game.level.waves.length)} / ${game.level.waves.length} 波`)}
        ${this.box('击杀', game.stats.kills)}${this.box('用时', this.fmtTime(game.time))}${this.box('剩余敌人', game.enemies.length)}
      </div>
      <p class="tip">提示：多利用阻断墙拉长路线，在拐角处布置冷凝力场与特斯拉线圈；英雄不要离开防线太远。</p>
      <div class="screen-actions">
        <button class="btn btn-primary" data-act="restart">重新挑战</button>
        <button class="btn" data-act="menu">返回关卡选择</button>
      </div>
    </div>`;
  },
};
