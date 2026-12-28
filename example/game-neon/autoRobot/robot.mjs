#!/usr/bin/env node
/**
 * 霓虹堡垒 · 无尽模式自动闯关机器人 v3
 *
 * 用法：
 *   node robot.mjs                         # 自动连接桥接，严格按游戏当前启用建筑开始无尽模式
 *   node robot.mjs --speed 3               # 设置游戏倍速（1~10，默认 2）
 *   node robot.mjs --continue              # 若已在无尽模式中则接着当前战局继续打
 *   node robot.mjs --enable-towers execute # 显式开启指定被禁用建筑（默认 none：完全尊重你的禁用设置！）
 *   node robot.mjs --retrain               # 先从游戏读取你的最新建筑属性并自动训练策略，再开始打
 *   node robot.mjs --dry-run               # 只打印规划动作，不真正执行
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BridgeClient } from './client.mjs';
import './brain.js';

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
const TICK_INTERVAL_MS = Number(argVal('--interval', 650));
// 默认 none：完全尊重用户在建筑设置里的启用/禁用开关（用户关掉 execute 后绝不私自打开）
const extraEnableRaw = argVal('--enable-towers', 'none');
const EXTRA_ENABLE = String(extraEnableRaw).split(',').map(s => s.trim()).filter(s => s && s !== 'none');

const sleep = ms => new Promise(r => setTimeout(r, ms));
function ts() { return new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
const log = (...a) => console.log(`[${ts()}]`, ...a);
const warn = (...a) => console.warn(`[${ts()}][!]`, ...a);

async function main() {
  log('霓虹堡垒 · 无尽模式自动机器人 v3 启动');
  log(`模式: ${DRY_RUN ? '只读预览(dry-run)' : '实战控制'} | 倍速: x${SPEED} | 建筑启用: 严格尊重游戏当前启用状态${EXTRA_ENABLE.length ? `，额外自动开启 [${EXTRA_ENABLE.join(',')}]` : ''}`);

  const client = await BridgeClient.autoDiscover({ preferred: URL_OPT });
  log(`已连接桥接服务: ${client.baseUrl}`);
  await client.waitOnline(60000);

  // ---------- 第一步：读取所有建筑的启用状态与属性参数 ----------
  const readMeta = () => client.exec(`(() => ({
    towers: JSON.parse(JSON.stringify(TOWERS)),
    tier: JSON.parse(JSON.stringify(TIER)),
    enabledMap: Object.fromEntries(Object.keys(TOWERS).map(t => [t, TowerTuning.isEnabled(t)])),
    overrides: JSON.parse(JSON.stringify(TowerTuning.overrides || {})),
    tierOverrides: JSON.parse(JSON.stringify(TowerTuning.tierOverrides || {})),
    disabled: JSON.parse(JSON.stringify(TowerTuning.disabled || {})),
  }))()`);

  let meta = await readMeta();
  const initiallyDisabled = Object.keys(meta.enabledMap).filter(t => !meta.enabledMap[t]);
  log(`共 ${Object.keys(meta.towers).length} 种建筑，启用 ${Object.keys(meta.towers).length - initiallyDisabled.length} 种` +
    (initiallyDisabled.length ? `，禁用: ${initiallyDisabled.join(', ')}` : '（全部启用）'));

  for (const t of EXTRA_ENABLE) {
    if (!meta.towers[t]) continue;
    if (!meta.enabledMap[t] && !DRY_RUN) {
      await client.exec(`TowerTuning.disabled['${t}'] = false; TowerTuning.save(); game.onTuningChanged && game.onTuningChanged(); UI.updateBuildBar && UI.updateBuildBar(game); true`);
      meta.enabledMap[t] = true;
      log(`按 --enable-towers 参数开启了建筑: ${t}`);
    }
  }

  // 同步一份 user-tuning.json，供 train-brain.mjs 使用当前真实属性训练
  const tuningPath = path.join(__dirname, 'user-tuning.json');
  fs.writeFileSync(tuningPath, JSON.stringify({
    changes: meta.overrides, tierChanges: meta.tierOverrides, disabled: meta.disabled,
  }, null, 2));

  // 检查是否需要重新训练（--retrain，或当前属性与已训练配置不匹配且无训练结果时提示）
  const trainedPath = path.join(__dirname, 'trained-config.json');
  let brainParams = {};
  const loadTrained = () => {
    if (fs.existsSync(trainedPath)) {
      try {
        const tr = JSON.parse(fs.readFileSync(trainedPath, 'utf8'));
        brainParams = tr.bestParams || {};
        log(`已加载训练策略参数 [${tr.bestName || 'default'}]（训练时间 ${tr.trainedAt || '未知'}）`);
        return tr;
      } catch {}
    }
    return null;
  };
  let trained = loadTrained();

  if (hasFlag('--retrain')) {
    log('开始按当前建筑属性重新训练策略（后台无头仿真约 1~2 分钟）...');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'train-brain.mjs'), '--rounds', '2'], {
      stdio: 'inherit', cwd: __dirname,
    });
    if (r.status !== 0) warn('训练脚本返回非零退出码，将继续使用已有参数');
    trained = loadTrained();
  }

  // ---------- 关卡开始 / 继续 ----------
  let snap = await client.state({ detail: 1, grid: 1 });
  const canContinueCurrent = snap.isEndless && snap.state === 'playing' && snap.levelIdx === 'endless';
  if (!CONTINUE_RUN || !canContinueCurrent) {
    if (DRY_RUN) log('[dry-run] 实战模式下此处会开启无尽新对局，当前仅预览画面');
    else {
      log('开启无尽模式新对局 (startLevel: "endless")...');
      await client.cmd('startLevel', { level: 'endless' });
      await sleep(300);
    }
  } else {
    log(`继续当前无尽对局：第 ${snap.wave.idx} 波，核心 ${snap.core.hp}/${snap.core.maxHp}，能量 ${snap.energy}`);
  }

  // 静态地形阻挡（核心 + 废墟障碍）与禁建格
  const staticTerrainBlocked = new Uint8Array(29 * 19);
  for (let y = 8; y < 11; y++) for (let x = 13; x < 16; x++) staticTerrainBlocked[y * 29 + x] = 1;
  const noBuildArr = new Uint8Array(29 * 19);
  const refreshStaticFromSnap = (st) => {
    if (!st.grid) return;
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 29; x++) {
        const i = y * 29 + x;
        if (st.grid[y][x] === 2) noBuildArr[i] = 1;
        if (st.grid[y][x] === 1 && !(x >= 13 && x <= 15 && y >= 8 && y <= 10)) {
          const hasTowerHere = (st.towers || []).some(t => t.gx === x && t.gy === y);
          if (!hasTowerHere) staticTerrainBlocked[i] = 1;
        }
      }
    }
  };
  refreshStaticFromSnap(snap);
  const portalsCache = (snap.portals || []).map(p => ({ gx: p.gx, gy: p.gy, side: p.side }));
  const pDir = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };
  for (const p of portalsCache) {
    const [dx, dy] = pDir[p.side] || [0, 0];
    for (let k = 0; k < 3; k++) {
      const tx = p.gx + dx * k, ty = p.gy + dy * k;
      if (tx >= 0 && ty >= 0 && tx < 29 && ty < 19) noBuildArr[ty * 29 + tx] = 1;
    }
  }

  let currentEnabledSet = new Set(Object.keys(meta.towers).filter(t => meta.enabledMap[t] || EXTRA_ENABLE.includes(t)));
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
    syncOccupiedFromTowers(g, towers) { for (const t of towers) g.occupied[t.gy * 29 + t.gx] = 1; },
    stuckMap: new Map(),
    buildBlacklist: new Map(),
    heroOrder: null,
  };
  let TOWERS_DEF_LIVE = meta.towers;
  let TIER_LIVE = meta.tier;

  const { createBrain } = globalThis.NeonBrain;
  const brain = createBrain(env, brainParams);

  let running = true;
  const shutdown = async () => {
    if (!running) return;
    running = false;
    log('\n收到退出信号，保存进度并退出...');
    try { if (!DRY_RUN) await client.cmd('save').catch(() => {}); } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (!DRY_RUN) {
    await client.batch([
      { action: 'setAutoFire', enabled: true },
      { action: 'setSpeed', speed: SPEED },
    ]).catch(() => {});
    await client.exec('api.preventAutoPause = true; true').catch(() => {});
  }

  log('进入主循环（Ctrl+C 退出并自动保存进度）\n');

  let lastStatsLog = 0;
  let lastWaveSeen = -1;
  let peakWave = snap.wave.idx || 0;
  let tickErrors = 0;
  let lastTuningCheck = 0;
  const failedBuildCount = new Map();

  while (running) {
    const loopStart = Date.now();
    try {
      snap = await client.state({ detail: 1, grid: 1 });
      refreshStaticFromSnap(snap);

      // 每轮用快照 levelTowers 的 enabled（内部即 TowerTuning.isEnabled）刷新启用集合
      if (Array.isArray(snap.levelTowers) && snap.levelTowers.length) {
        currentEnabledSet = new Set(snap.levelTowers.filter(t => t.enabled).map(t => t.type));
      }

      // 每 30 秒检查一次用户是否在游戏内修改了建筑属性或启用状态；若变了自动热加载新属性并重新训练
      if (!DRY_RUN && Date.now() - lastTuningCheck > 30000) {
        lastTuningCheck = Date.now();
        const m2 = await readMeta();
        const changed = JSON.stringify(m2.overrides) !== JSON.stringify(meta.overrides)
          || JSON.stringify(m2.tierOverrides) !== JSON.stringify(meta.tierOverrides)
          || JSON.stringify(m2.disabled) !== JSON.stringify(meta.disabled);
        meta = m2;
        TOWERS_DEF_LIVE = m2.towers;
        TIER_LIVE = m2.tier;
        if (changed) {
          log('检测到建筑属性/启用设置被修改，重新加载属性并热训练策略...');
          fs.writeFileSync(tuningPath, JSON.stringify({ changes: m2.overrides, tierChanges: m2.tierOverrides, disabled: m2.disabled }, null, 2));
          try {
            const r = spawnSync(process.execPath, [path.join(__dirname, 'train-brain.mjs'), '--rounds', '1'], { stdio: 'pipe', cwd: __dirname, timeout: 180000 });
            if (r.status === 0 && loadTrained()) {
              // 保留缓存，用新参数重建 brain
              const b2 = createBrain(env, brainParams);
              Object.setPrototypeOf(b2, Object.getPrototypeOf(brain));
              for (const k of Object.keys(b2)) brain[k] = b2[k];
              log('热训练完成，新策略参数已生效');
            }
          } catch (e) { warn(`热训练跳过: ${e.message}`); }
        }
      }

      if (snap.state === 'defeat') {
        peakWave = Math.max(peakWave, snap.wave.idx);
        log(`\n=== 本局结束，最终到达第 ${snap.wave.idx} 波！历史最佳: ${snap.progress && snap.progress.bestEndless} 波 ===`);
        log(`击杀 ${snap.stats.kills}，漏怪 ${snap.stats.leaks}，英雄等级 Lv.${snap.hero ? snap.hero.level : '?'}，游戏时长 ${Math.round(snap.time)}s`);
        if (!hasFlag('--no-restart') && !DRY_RUN) {
          log('4 秒后自动开启新一轮无尽模式（Ctrl+C 终止）...');
          await sleep(4000);
          if (!running) break;
          await client.cmd('startLevel', { level: 'endless' });
          lastWaveSeen = -1;
          brain.resetCache();
          env.stuckMap.clear();
          env.heroOrder = null;
          env.stepCursor = null;
          env.everBuiltWalls = null;
          env.wallDeathCounts = null;
          env.prevWallCoords = null;
          continue;
        } else break;
      }

      if (snap.state !== 'playing') {
        await sleep(900);
        continue;
      }

      // 倍速处理：启动时已按 --speed 设置；此后若玩家手动点「速度」按钮或按 F 切换 1~5 倍速，尊重玩家选择不再强行拉回
      // （玩家也可随时通过 --speed 指定初始倍速；如需强制锁定倍速可加 --lock-speed）
      const lockSpeed = hasFlag('--lock-speed');
      if (!DRY_RUN && (lockSpeed ? snap.speed !== SPEED : !snap.autoFire)) {
        await client.batch([
          ...(snap.autoFire ? [] : [{ action: 'setAutoFire', enabled: true }]),
          ...(lockSpeed && snap.speed !== SPEED ? [{ action: 'setSpeed', speed: SPEED }] : []),
        ]).catch(() => {});
      }

      liveTowers = (snap.towers || []).map(t => Object.assign({}, t, {
        range: t.range || TOWERS_DEF_LIVE[t.type].range,
        maxLvl: t.maxLvl || 5,
        x: t.x !== undefined ? t.x : t.gx * 40 + 20,
        y: t.y !== undefined ? t.y : t.gy * 40 + 20,
      }));
      const enemies = snap.enemies || [];
      peakWave = Math.max(peakWave, snap.wave.idx);

      const plan = brain.tick(snap, { towers: liveTowers, enemies });
      const safeActions = plan.actions.filter(a => {
        if (a.action === 'build' && !currentEnabledSet.has(a.type)) return false; // 严格不建未启用建筑
        if (a.action === 'upgrade') {
          // 本地预检：确认目标建筑当前还在场上，避免对已消失的塔发指令（虽然 api 已容错）
          const exists = liveTowers.some(t => t.gx === a.gx && t.gy === a.gy);
          return exists;
        }
        return true;
      });

      if (safeActions.length && !DRY_RUN) {
        const r = await client.batch(safeActions, { stopOnError: false, timeoutMs: 20000 });
        // 统计失败项并做冷却退避（比如某位置临时被敌人挡住放不了，冷却 10 秒再试，不刷报错）
        if (r && Array.isArray(r.results)) {
          for (let i = 0; i < Math.min(r.results.length, safeActions.length); i++) {
            const res = r.results[i], act = safeActions[i];
            if (res && (res.ok === false || res.error) && act.action === 'build') {
              const key = `${act.type}@${act.gx},${act.gy}`;
              failedBuildCount.set(key, (failedBuildCount.get(key) || 0) + 1);
            }
          }
        }
      }

      const nowMs = Date.now();
      if (nowMs - lastStatsLog > 8000 || (snap.wave.idx !== lastWaveSeen && nowMs - lastStatsLog > 1500)) {
        lastStatsLog = nowMs;
        lastWaveSeen = snap.wave.idx;
        const avgLvl = liveTowers.length ? (liveTowers.reduce((s, t) => s + t.lvl, 0) / liveTowers.length).toFixed(1) : '0';
        const demo = enemies.filter(e => e.type === 'demolisher').length;
        console.log(`波次 ${String(snap.wave.idx).padStart(3)}(${snap.wave.state === 'prep' ? '准备' : '战斗'}) | 核心 ${snap.core.hp}/${snap.core.maxHp}(盾${snap.core.shield}) | 英雄 Lv.${snap.hero.level}(${snap.hero.hp}血) | 能量 ${snap.energy} | 塔 ${liveTowers.length}(均Lv${avgLvl}) | 敌 ${enemies.length}${demo ? `[爆破兽${demo}]` : ''}+${snap.counts ? snap.counts.spawnQueue : 0} | 击杀 ${snap.stats.kills} | 最佳 ${peakWave}`);
        if (DRY_RUN && safeActions.length) console.log('   [规划]', JSON.stringify(safeActions.slice(0, 10)));
        else if (plan.notes.length) log('  操作:', plan.notes.slice(0, 5).join(' | '));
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
  console.error('机器人启动失败:', err && err.message ? err.message : err);
  process.exit(1);
});
