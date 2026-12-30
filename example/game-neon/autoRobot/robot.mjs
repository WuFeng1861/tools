#!/usr/bin/env node
/**
 * 霓虹堡垒 · 无尽模式自动闯关机器人 v4（接入进化策略库 + 版本自适应 + 实战战绩永久记录）
 *
 * 用法：
 *   node robot.mjs                          # 自动模式（优先打当前版本实战最佳策略，穿插验证 Top10 新策略）
 *   node robot.mjs --speed 3                # 设置初始游戏倍速（默认 2）
 *   node robot.mjs --continue               # 若已在无尽模式中则接着当前战局继续打（不清空本局战绩归属）
 *   node robot.mjs --strategy <ID>          # 直接指定策略 ID 进入手动实战模式（等价于 strategy-cli use <ID>）
 *   node robot.mjs --auto                   # 强制使用自动模式启动（忽略 strategy-cli 之前的手动指定）
 *   node robot.mjs --enable-towers execute  # 额外自动开启指定被禁用建筑（默认严格尊重禁用设置）
 *   node robot.mjs --no-restart             # 失败后退出而不自动开新局
 *
 * 策略库联动：
 *   - 策略由后台进化器 evolve.mjs 持续进化并写入 strategies/versions/<版本指纹>.json
 *   - 运行中每 6 秒检查一次策略控制指令（strategy-cli.mjs use / auto）与游戏内建筑属性/启停变化
 *   - 每次实战都会把该策略晋升/登记到当前版本的 played 永久档案，并刷新其历史最佳波次
 *   - played 中的策略永不自动淘汰，只能通过 strategy-cli.mjs delete <ID> 手动删除
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BridgeClient } from './client.mjs';
import './brain.js';
import { computeVersionKey, describeVersion } from './version-key.mjs';
import {
  loadIndex, loadVersion, loadVersionByMeta, findStrategy, pickAutoStrategy,
  registerBattleUse, recordBattleResult, saveIndex, STRATEGY_DIR,
  saveLiveBattle, loadLiveBattle, clearLiveBattle,
} from './strategy-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function hasFlag(name) { return args.includes(name); }
function argVal(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
}

const SPEED = Math.max(1, Math.min(10, Number(argVal('--speed', 2))));
const CONTINUE_RUN = hasFlag('--continue') || hasFlag('--resume');
const DRY_RUN = hasFlag('--dry-run');
const URL_OPT = argVal('--url', null);
const TICK_INTERVAL_MS = Number(argVal('--interval', 600));
const CLI_STRATEGY_ID = argVal('--strategy', null);
const FORCE_AUTO = hasFlag('--auto');
const extraEnableRaw = argVal('--enable-towers', 'none');
const EXTRA_ENABLE = String(extraEnableRaw).split(',').map(s => s.trim()).filter(s => s && s !== 'none');

const sleep = ms => new Promise(r => setTimeout(r, ms));
function ts() { return new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
const log = (...a) => console.log(`[${ts()}]`, ...a);
const warn = (...a) => console.warn(`[${ts()}][!]`, ...a);

// ---------------- 主逻辑 ----------------
async function main() {
  log('霓虹堡垒 · 无尽模式自动机器人 v4（进化策略库版）启动');
  log(`模式: ${DRY_RUN ? '只读预览(dry-run)' : '实战控制'} | 初始倍速: x${SPEED} | 策略来源: 策略库 (strategies/)`);

  if (CLI_STRATEGY_ID) {
    const found = findStrategy(CLI_STRATEGY_ID);
    if (!found) { console.error(`未找到策略 ID: ${CLI_STRATEGY_ID}`); process.exit(1); }
    saveIndex({ mode: 'manual', selectedStrategyId: found.strategy.id, activeVersionKey: found.versionKey });
    log(`已通过 --strategy 指定策略 [${found.strategy.id}]`);
  } else if (FORCE_AUTO) {
    saveIndex({ mode: 'auto', selectedStrategyId: null });
  }

  const client = await BridgeClient.autoDiscover({ preferred: URL_OPT });
  log(`已连接桥接服务: ${client.baseUrl}`);
  await client.waitOnline(60000);

  // ---------- 读取完整实时属性（含嵌套字段展开后的 TOWERS / TIER / overrides / tierOverrides / disabled 以及怪物调校与成长曲线） ----------
  const readMeta = () => client.exec(`(() => ({
    towers: JSON.parse(JSON.stringify(TOWERS)),
    tier: JSON.parse(JSON.stringify(TIER)),
    enabledMap: Object.fromEntries(Object.keys(TOWERS).map(t => [t, TowerTuning.isEnabled(t)])),
    overrides: JSON.parse(JSON.stringify(TowerTuning.overrides || {})),
    tierOverrides: JSON.parse(JSON.stringify(TowerTuning.tierOverrides || {})),
    disabled: Object.fromEntries(Object.keys(TOWERS).filter(t => !TowerTuning.isEnabled(t)).map(t => [t, true])),
    monsters: (typeof MonsterTuning !== 'undefined') ? MonsterTuning.exportMeta() : { overrides: {}, growth: {} },
  }))()`);

  let meta = await readMeta();
  // 注意：normalizeTuningMeta 优先用 enabledMap，与 evolve.mjs 保持一致
  const syncUserTuningFile = (m) => {
    try {
      fs.writeFileSync(path.join(__dirname, 'user-tuning.json'), JSON.stringify({
        changes: m.overrides || {}, tierChanges: m.tierOverrides || {}, disabled: m.disabled || {},
        monsters: m.monsters || { overrides: {}, growth: {} },
      }, null, 2));
    } catch {}
  };
  syncUserTuningFile(meta);

  // 恢复上次进程被强行终止时未结算的实战战绩（运行中每 ~8 秒写一次 live-battle.json 检查点）
  if (!DRY_RUN) {
    try {
      const pending = loadLiveBattle();
      if (pending && pending.versionKey && pending.strategyId && (pending.peakWave || 0) > 1) {
        const entry = recordBattleResult(pending.versionKey, pending.strategyId, {
          wave: pending.peakWave, coreHp: pending.coreHp || 0, maxCoreHp: pending.maxCoreHp || 150,
          time: pending.time || 0, kills: pending.kills || 0, reason: 'recovered',
        });
        if (entry) log(`♻ 已恢复上次异常中断的实战战绩：策略 [${pending.strategyId}] 到达第 ${pending.peakWave} 波（已写入永久档案）`);
        clearLiveBattle();
      }
    } catch (e) { warn(`恢复未结算战绩失败: ${e.message}`); }
  }
  const initiallyDisabled = Object.keys(meta.enabledMap).filter(t => !meta.enabledMap[t]);
  log(`当前规则版本 [${computeVersionKey(meta)}]：启用 ${Object.keys(meta.towers).length - initiallyDisabled.length} 种` +
    (initiallyDisabled.length ? `，禁用: ${initiallyDisabled.join(', ')}` : '（全部启用）') + ` | ${describeVersion(meta)}`);

  // 额外开启建筑（可选参数）
  for (const t of EXTRA_ENABLE) {
    if (meta.towers[t] && !meta.enabledMap[t] && !DRY_RUN) {
      await client.exec(`TowerTuning.disabled['${t}'] = false; TowerTuning.save(); game.onTuningChanged && game.onTuningChanged(); UI.updateBuildBar && UI.updateBuildBar(game); true`);
      meta.enabledMap[t] = true; meta.disabled[t] = false;
      log(`按 --enable-towers 参数开启了建筑: ${t}`);
    }
  }

  // ---------- 静态地形网格 ----------
  let snap = await client.state({ detail: 1, grid: 1 });
  const staticTerrainBlocked = new Uint8Array(29 * 19);
  const noBuildArr = new Uint8Array(29 * 19);
  const computeStaticTerrain = (st) => {
    staticTerrainBlocked.fill(0); noBuildArr.fill(0);
    for (let y = 8; y < 11; y++) for (let x = 13; x < 16; x++) staticTerrainBlocked[y * 29 + x] = 1;
    if (!st.grid) return;
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 29; x++) {
        const i = y * 29 + x;
        if (st.grid[y][x] === 2) noBuildArr[i] = 1;
        if (st.grid[y][x] === 1 && !(x >= 13 && x <= 15 && y >= 8 && y <= 10)) {
          const hasTower = (st.towers || []).some(t => t.gx === x && t.gy === y);
          if (!hasTower) staticTerrainBlocked[i] = 1;
        }
      }
    }
    const pDir = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };
    for (const p of (st.portals || [])) {
      const [dx, dy] = pDir[p.side] || [0, 0];
      for (let k = 0; k < 3; k++) {
        const tx = p.gx + dx * k, ty = p.gy + dy * k;
        if (tx >= 0 && ty >= 0 && tx < 29 && ty < 19) noBuildArr[ty * 29 + tx] = 1;
      }
    }
  };
  computeStaticTerrain(snap);
  const portalsCache = (snap.portals || []).map(p => ({ gx: p.gx, gy: p.gy, side: p.side }));

  let currentEnabledSet = new Set(Object.keys(meta.towers).filter(t => meta.enabledMap[t] || EXTRA_ENABLE.includes(t)));
  let TOWERS_DEF_LIVE = meta.towers;
  let TIER_LIVE = meta.tier;
  let liveTowers = [];

  const env = {
    getGrid() {
      const blocked = new Uint8Array(staticTerrainBlocked);
      const occupied = new Uint8Array(29 * 19);
      for (const t of liveTowers) {
        const i = t.gy * 29 + t.gx;
        occupied[i] = 1;
        if (!['mire', 'lava', 'spore', 'bomb', 'mine'].includes(t.type)) blocked[i] = 1;
      }
      return { blocked, noBuild: noBuildArr, occupied };
    },
    getInitialBlocked: () => staticTerrainBlocked,
    getPortals: () => portalsCache,
    getTowerDefs: () => TOWERS_DEF_LIVE,
    getTier: () => TIER_LIVE,
    isDisabled: type => !currentEnabledSet.has(type),
    getEnabledTypes: () => currentEnabledSet,
    syncOccupiedFromTowers(g, towers) {
      g.occupied.fill(0);
      for (const t of towers) {
        if (!['mire', 'lava', 'spore', 'bomb', 'mine'].includes(t.type)) g.occupied[t.gy * 29 + t.gx] = 1;
      }
    },
    stuckMap: new Map(),
    buildBlacklist: new Map(),
    heroOrder: null,
  };

  const { createBrain } = globalThis.NeonBrain;
  let brain = createBrain(env, {});

  // ---------------- 策略选择与切换状态 ----------------
  const ctrl = {
    currentStrategy: null,      // { id, name, genome, isPlayedInStore }
    currentVersionKey: computeVersionKey(meta),
    runIndex: 0,                // 本进程已完成的对局数
    runsSinceUntriedTrial: 0,   // auto 模式距离上次测试未实战策略过了几局
    lastManualSelectedId: undefined, // 上次读取到的手动指定 ID
    forceRestartNext: false,
    battleStartTime: 0,
    peakWave: 0,
    peakCore: 0,
    recordedForRun: false,
  };

  function buildAndApplyBrain(strategyInfo, versionKeyForBrain) {
    const genome = (strategyInfo && strategyInfo.genome) || {};
    brain = createBrain(env, genome);
    env.heroOrder = null;
    env.stepCursor = null;
    if (strategyInfo) {
      const isP = strategyInfo._isPlayedFlag;
      ctrl.currentStrategy = { id: strategyInfo.id, name: strategyInfo.name, genome, isPlayed: isP, versionKey: versionKeyForBrain };
      // 登记实战：未实战的立即晋升到 played 永久档案（不自动删除）
      if (!DRY_RUN) {
        try {
          const entry = registerBattleUse(versionKeyForBrain, { id: strategyInfo.id, name: strategyInfo.name, genome, simScore: strategyInfo.simScore, simMinWave: strategyInfo.simMinWave }, meta);
          if (entry && entry.id && entry.id !== ctrl.currentStrategy.id) {
            log(`策略 ID [${ctrl.currentStrategy.id}] 已在其它版本存在，当前版本重新登记为 [${entry.id}]`);
            ctrl.currentStrategy.id = entry.id;
          }
          strategyInfo._isPlayedFlag = true;
        } catch (e) { warn(`策略入库异常: ${e.message}`); }
      }
    } else {
      ctrl.currentStrategy = null;
    }
    const label = ctrl.currentStrategy ? `[${ctrl.currentStrategy.id}] ${ctrl.currentStrategy.name}` : '默认兜底基因组';
    log(`>>> 当前实战策略切换为：${label}（版本 ${versionKeyForBrain}）`);
  }

  // 决定下一局用哪个策略（返回 { strategy, isNewForBattle, forceRestart }）
  function chooseNextStrategy(liveMeta, isNewGame) {
    const idx = loadIndex();
    const versionKey = computeVersionKey(liveMeta);

    // 1. 手动模式：固定使用 selectedStrategyId（仅限当前版本；跨版本策略在版本变化后回退自动模式，避免跨版本重复登记同一 ID）
    if (idx.mode === 'manual' && idx.selectedStrategyId) {
      const manualChanged = ctrl.lastManualSelectedId !== idx.selectedStrategyId;
      ctrl.lastManualSelectedId = idx.selectedStrategyId;
      const sameCurrent = ctrl.currentStrategy
        && ctrl.currentStrategy.id === idx.selectedStrategyId
        && ctrl.currentStrategy.versionKey === versionKey;
      if (sameCurrent && !isNewGame && !manualChanged) {
        return { keepCurrent: true };
      }
      const found = findStrategy(idx.selectedStrategyId);
      if (found && found.versionKey === versionKey) {
        const changed = manualChanged || (!!ctrl.currentStrategy && ctrl.currentStrategy.id !== found.strategy.id);
        return { strategy: { ...found.strategy, _isPlayedFlag: found.inPlayed }, versionKey, restartIfChanged: changed };
      }
      if (found && found.versionKey !== versionKey) {
        warn(`手动指定的策略 [${found.strategy.id}] 属于版本 ${found.versionKey}，与当前建筑版本 ${versionKey} 不一致，自动回退为当前版本的自动策略（原手动选择已清除）`);
      } else {
        warn(`手动指定的策略 ${idx.selectedStrategyId} 未找到（可能已删除），回退到自动策略`);
      }
      saveIndex({ mode: 'auto', selectedStrategyId: null, activeVersionKey: versionKey });
      ctrl.lastManualSelectedId = null;
    } else {
      ctrl.lastManualSelectedId = idx.selectedStrategyId;
    }

    // 2. 自动模式：优先使用当前版本实战最佳；同时穿插验证未实战 Top10 的新候选（让新策略进入实战永久档案并刷新战绩）
    const doc = loadVersion(versionKey, liveMeta);
    if (isNewGame) {
      // 若当前版本一个实战档案都没有：直接挑未实战榜一开局
      if (!doc.played.length && doc.untried.length) {
        return { strategy: { ...doc.untried[0], _isPlayedFlag: false }, versionKey, restartIfChanged: true };
      }
      // 穿插测试未实战候选：每完成 3 局主力策略，或存在未实战且 simScore 明显高于最佳实战分的新策略时，测试榜一未实战策略
      const bestPlayed = doc.played.slice().sort((a, b) => (b.bestWave || 0) - (a.bestWave || 0))[0];
      const topUntried = doc.untried[0];
      const promisingNew = topUntried && bestPlayed && (topUntried.simScore || 0) > (bestPlayed.simScore || 0) * 1.08;
      const shouldTrial = topUntried && (ctrl.runsSinceUntriedTrial >= 3 || promisingNew || doc.played.length < 2);
      if (shouldTrial && (!ctrl.currentStrategy || ctrl.currentStrategy.id !== topUntried.id || ctrl.runsSinceUntriedTrial >= 3)) {
        return { strategy: { ...topUntried, _isPlayedFlag: false }, versionKey, restartIfChanged: true };
      }
      if (bestPlayed) {
        return { strategy: { ...bestPlayed, _isPlayedFlag: true }, versionKey, restartIfChanged: true };
      }
    }

    if (ctrl.currentStrategy) return { keepCurrent: true };
    const picked = pickAutoStrategy(doc);
    if (picked) return { strategy: { ...picked.strategy, _isPlayedFlag: picked.isPlayed }, versionKey, restartIfChanged: false };
    return { strategy: null, versionKey };
  }

  // 开局设置（在 startLevel 之后执行，因为 startLevel 会重置 autoFire 等）
  async function applyGameStartSettings() {
    if (DRY_RUN) return;
    await client.batch([
      { action: 'setAutoFire', enabled: true },
      { action: 'setSpeed', speed: SPEED },
    ]).catch(() => {});
    await client.exec('api.preventAutoPause = true; true').catch(() => {});
  }

  // 战绩记录（每局 defeat 时或玩家中途切换策略时结算本局；结算到本局策略所属的版本）
  function flushBattleRecord(liveMeta, reason) {
    if (DRY_RUN || !ctrl.currentStrategy || ctrl.recordedForRun) return;
    const waveReached = Math.max(ctrl.peakWave || 0, snap.wave ? snap.wave.idx : 0);
    // 若刚开局还没打（waveIdx<=1 且时间极短）不刷无意义记录
    if (waveReached <= 1 && (snap.time || 0) < 60) return;
    try {
      const vk = ctrl.currentStrategy.versionKey || ctrl.currentVersionKey || computeVersionKey(liveMeta);
      recordBattleResult(vk, ctrl.currentStrategy.id, {
        wave: waveReached,
        coreHp: Math.round((snap.core && snap.core.hp) || ctrl.peakCore || 0),
        maxCoreHp: snap.core ? snap.core.maxHp : 150,
        time: snap.time || 0,
        kills: snap.stats ? snap.stats.kills : 0,
        reason,
      });
      log(`📝 实战战绩已记入永久档案：策略 [${ctrl.currentStrategy.id}] 到达第 ${waveReached} 波（原因: ${reason}）`);
      clearLiveBattle();
    } catch (e) { warn(`记录战绩失败: ${e.message}`); }
    ctrl.recordedForRun = true;
  }

  // ---------- 初始开局 ----------
  ctrl.currentVersionKey = computeVersionKey(meta);
  {
    const sel = chooseNextStrategy(meta, true);
    buildAndApplyBrain(sel.strategy || null, sel.versionKey);
    ctrl.currentVersionKey = sel.versionKey;
  }

  const canContinueCurrent = snap.isEndless && snap.state === 'playing' && snap.levelIdx === 'endless';
  if (canContinueCurrent) {
    log(`继续当前无尽对局：第 ${snap.wave.idx} 波，核心 ${snap.core.hp}/${snap.core.maxHp}，能量 ${snap.energy}`);
    ctrl.peakWave = snap.wave.idx;
    ctrl.battleStartTime = Date.now();
  } else if (!DRY_RUN) {
    log('开启无尽模式新对局...');
    await client.cmd('startLevel', { level: 'endless' });
    await sleep(250);
    await applyGameStartSettings();
    snap = await client.state({ detail: 1, grid: 1 });
    computeStaticTerrain(snap);
    ctrl.battleStartTime = Date.now();
    ctrl.recordedForRun = false;
  }

  let running = true;
  const shutdown = async () => {
    if (!running) return;
    running = false;
    log('\n收到退出信号，结算本局战绩并保存进度...');
    try {
      if (!DRY_RUN) {
        snap = await client.state({ detail: 0 }).catch(() => snap);
        flushBattleRecord(meta, 'robot-exit');
        await client.cmd('save').catch(() => {});
      }
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  log('进入主循环（可用 node strategy-cli.mjs use <ID> / auto / list 实时控制策略）\n');

  let lastStatsLog = 0, lastWaveSeen = -1, tickErrors = 0;
  let lastTuningCheck = 0, lastIndexPoll = 0, lastUiCheck = 0;
  const failedBuildCount = new Map();

  while (running) {
    const loopStart = Date.now();
    try {
      snap = await client.state({ detail: 1, grid: 1 });
      if (snap.grid) computeStaticTerrain(snap); // 持续跟踪场上是否有非策略塔（如手动摆放）
      if (Array.isArray(snap.levelTowers) && snap.levelTowers.length) {
        currentEnabledSet = new Set(snap.levelTowers.filter(t => t.enabled).map(t => t.type));
      }

      // 每 6 秒轮询策略控制（strategy-cli use/auto/delete）与游戏属性/启停变化
      const nowMs = Date.now();
      if (nowMs - lastIndexPoll > 6000) {
        lastIndexPoll = nowMs;
        const idx = loadIndex();

        // 每 12 秒刷新一次实时建筑属性与启停（或 game.state 切换后）
        let metaRefreshed = false;
        if (nowMs - lastTuningCheck > 12000) {
          lastTuningCheck = nowMs;
          try {
            const m2 = await readMeta();
            const oldVk = computeVersionKey(meta);
            const newVk = computeVersionKey(m2);
            meta = m2;
            metaRefreshed = true;
            TOWERS_DEF_LIVE = m2.towers;
            TIER_LIVE = m2.tier;
            currentEnabledSet = new Set(Object.keys(m2.towers).filter(t => m2.enabledMap[t] || EXTRA_ENABLE.includes(t)));
            syncUserTuningFile(m2);
            if (oldVk !== newVk) {
              log(`🔔 检测到建筑 / 怪物属性、成长曲线或规则源码改变！版本切换 ${oldVk} -> ${newVk} [${describeVersion(m2)}]`);
              // 版本变化时热切换为该版本适配的策略（不中断当前对局，立即按新属性性价比调整）
              const sel = chooseNextStrategy(m2, true);
              if (!ctrl.recordedForRun) flushBattleRecord(m2, 'version-switch');
              buildAndApplyBrain(sel.strategy || null, newVk);
              ctrl.currentVersionKey = newVk;
              // 同步当前对局战绩归属到新版本以便后续追踪
              ctrl.recordedForRun = false;
              ctrl.peakWave = snap.wave ? snap.wave.idx : 0;
              ctrl.battleStartTime = Date.now();
            }
          } catch (e) { warn(`读取建筑属性失败: ${e.message}`); }
        }

        // 手动指定策略切换（无需等 12 秒属性检查）
        if (idx.mode === 'manual' && idx.selectedStrategyId && (idx.selectedStrategyId !== (ctrl.currentStrategy && ctrl.currentStrategy.id))) {
          const curVk = computeVersionKey(meta);
          const found = findStrategy(idx.selectedStrategyId);
          if (found && found.versionKey !== curVk) {
            warn(`手动指定的策略 [${found.strategy.id}] 属于版本 ${found.versionKey}，与当前建筑版本 ${curVk} 不一致，保持当前策略（请先恢复对应建筑版本或改用当前版本策略）`);
            saveIndex({ mode: 'auto', selectedStrategyId: null, activeVersionKey: curVk });
          } else if (found) {
            if (!ctrl.recordedForRun) flushBattleRecord(meta, 'strategy-switch');
            log(`收到策略切换指令，立即切换到手动指定策略 [${found.strategy.id}] 并开启新局`);
            buildAndApplyBrain({ ...found.strategy, _isPlayedFlag: found.inPlayed }, curVk);
            ctrl.currentVersionKey = curVk;
            ctrl.runsSinceUntriedTrial = 0;
            ctrl.recordedForRun = false;
            if (!DRY_RUN) {
              await client.cmd('startLevel', { level: 'endless' });
              await sleep(250);
              await applyGameStartSettings();
              snap = await client.state({ detail: 1, grid: 1 });
              ctrl.peakWave = 0; ctrl.peakCore = snap.core.hp; ctrl.battleStartTime = Date.now();
            }
          }
        }
      }

      if (snap.state === 'defeat') {
        ctrl.peakWave = Math.max(ctrl.peakWave, snap.wave.idx);
        log(`\n=== 本局结束，最终到达第 ${snap.wave.idx} 波！历史最佳: ${snap.progress && snap.progress.bestEndless} 波 ===`);
        log(`击杀 ${snap.stats.kills}，漏怪 ${snap.stats.leaks}，英雄等级 Lv.${snap.hero ? snap.hero.level : '?'}，游戏时长 ${Math.round(snap.time)}s`);
        flushBattleRecord(meta, 'defeat');

        if (!hasFlag('--no-restart') && !DRY_RUN) {
          await sleep(1500);
          if (!running) break;
          // 结算后更新 runIndex，选择下一局策略
          ctrl.runIndex++;
          const sel = chooseNextStrategy(meta, true);
          if (sel.strategy && (!ctrl.currentStrategy || sel.strategy.id !== ctrl.currentStrategy.id)) {
            // 必须在 buildAndApplyBrain 之前判断是否为未实战首次试打（登记后 _isPlayedFlag 会被置 true）
            const wasUntried = sel.strategy._isPlayedFlag === false;
            buildAndApplyBrain(sel.strategy, sel.versionKey || computeVersionKey(meta));
            ctrl.runsSinceUntriedTrial = wasUntried ? 0 : ctrl.runsSinceUntriedTrial + 1;
          } else {
            ctrl.runsSinceUntriedTrial++;
          }
          await client.cmd('startLevel', { level: 'endless' });
          await sleep(250);
          await applyGameStartSettings();
          snap = await client.state({ detail: 1, grid: 1 }).catch(() => snap);
          ctrl.recordedForRun = false;
          ctrl.peakWave = snap.wave ? snap.wave.idx : 1;
          ctrl.peakCore = snap.core ? snap.core.hp : 150;
          ctrl.battleStartTime = Date.now();
          continue;
        } else break;
      }

      if (snap.state !== 'playing') {
        await sleep(900);
        continue;
      }

      // 倍速与自瞄保持
      const lockSpeed = hasFlag('--lock-speed');
      if (!DRY_RUN && (lockSpeed ? snap.speed !== SPEED : !snap.autoFire)) {
        await client.batch([
          ...(!snap.autoFire ? [{ action: 'setAutoFire', enabled: true }] : []),
          ...(lockSpeed && snap.speed !== SPEED ? [{ action: 'setSpeed', speed: SPEED }] : []),
        ]).catch(() => {});
      }

      liveTowers = (snap.towers || []).map(t => Object.assign({}, t, {
        range: t.range || (TOWERS_DEF_LIVE[t.type] ? TOWERS_DEF_LIVE[t.type].range : 120),
        maxLvl: t.maxLvl || 5,
        x: t.x !== undefined ? t.x : t.gx * 40 + 20,
        y: t.y !== undefined ? t.y : t.gy * 40 + 20,
      }));
      const enemies = snap.enemies || [];
      ctrl.peakWave = Math.max(ctrl.peakWave, snap.wave.idx);
      ctrl.peakCore = Math.max(ctrl.peakCore, snap.core.hp);

      const plan = brain.tick(snap, { towers: liveTowers, enemies });
      const safeActions = plan.actions.filter(a => {
        if (a.action === 'build' && !currentEnabledSet.has(a.type)) return false; // 严格不建禁用建筑
        if (a.action === 'upgrade' || a.action === 'sell') {
          return liveTowers.some(t => t.gx === a.gx && t.gy === a.gy);
        }
        return true;
      });

      if (safeActions.length && !DRY_RUN) {
        const r = await client.batch(safeActions, { stopOnError: false, timeoutMs: 20000 });
        if (r && Array.isArray(r.results)) {
          for (let i = 0; i < Math.min(r.results.length, safeActions.length); i++) {
            const res = r.results[i], act = safeActions[i];
            if (res && (res.ok === false || res.error) && act.action === 'build') {
              // 若因临时位置阻挡失败，10 秒内该格不再反复尝试
              if (/敌人阻挡|英雄在此|已有建筑/.test(res.reason || '')) {
                env.buildBlacklist.set(act.gx + ',' + act.gy, (snap.time || 0) + 8);
              }
            }
          }
        }
      }

      if (nowMs - lastStatsLog > 8000 || (snap.wave.idx !== lastWaveSeen && nowMs - lastStatsLog > 1500)) {
        lastStatsLog = nowMs;
        lastWaveSeen = snap.wave.idx;
        // 写入当前对局检查点：进程被强行结束时，下次启动可恢复本条战绩
        if (!DRY_RUN && ctrl.currentStrategy && snap.wave && snap.wave.idx >= 1) {
          saveLiveBattle({
            versionKey: ctrl.currentStrategy.versionKey, strategyId: ctrl.currentStrategy.id,
            peakWave: ctrl.peakWave, coreHp: Math.round((snap.core && snap.core.hp) || 0),
            maxCoreHp: (snap.core && snap.core.maxHp) || 150,
            time: Math.round(snap.time || 0), kills: snap.stats ? snap.stats.kills : 0,
          });
        }
        const avgLvl = liveTowers.length ? (liveTowers.reduce((s, t) => s + t.lvl, 0) / liveTowers.length).toFixed(1) : '0';
        const demo = enemies.filter(e => e.type === 'demolisher').length;
        const sLabel = ctrl.currentStrategy ? `${ctrl.currentStrategy.id.slice(0, 12)}` : 'default';
        console.log(`波次 ${String(snap.wave.idx).padStart(3)}(${snap.wave.state === 'prep' ? '准备' : '战斗'}) | 核心 ${snap.core.hp}/${snap.core.maxHp}(盾${snap.core.shield}) | 英雄 Lv.${snap.hero.level}(${snap.hero.hp}血) | 能量 ${snap.energy} | 塔 ${liveTowers.length}(均Lv${avgLvl}) | 敌 ${enemies.length}${demo ? `[爆破兽${demo}]` : ''}+${snap.counts ? snap.counts.spawnQueue : 0} | 策略 ${sLabel}`);
        if (DRY_RUN && safeActions.length) console.log('   [规划]', JSON.stringify(safeActions.slice(0, 10)));
      }
      tickErrors = 0;
    } catch (err) {
      tickErrors++;
      warn(`主循环异常（连续第 ${tickErrors} 次）: ${err.message}`);
      if (tickErrors >= 8) {
        try { await client.waitOnline(30000); tickErrors = 0; } catch (e) { warn(`桥接重连等待失败: ${e.message}`); }
      }
    }
    await sleep(Math.max(80, TICK_INTERVAL_MS - (Date.now() - loopStart)));
  }
}

main().catch(err => {
  console.error('机器人启动失败:', err && err.stack ? err.stack : err);
  process.exit(1);
});
