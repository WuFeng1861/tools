#!/usr/bin/env node
/**
 * 霓虹堡垒 · 策略库命令行管理工具（strategy-cli.mjs）
 *
 * 常用命令（也可直接双击 strategy-cli.bat 进入交互菜单）：
 *   node strategy-cli.mjs list                 # 查看当前建筑版本下的 未实战 Top10 与 实战永久档案
 *   node strategy-cli.mjs list --version all   # 查看所有版本的策略统计
 *   node strategy-cli.mjs versions             # 查看所有建筑属性/启停版本及各自最佳波次
 *   node strategy-cli.mjs use <策略ID>          # 指定某策略投入实战（机器人会自动切到该策略并开新局）
 *   node strategy-cli.mjs auto                 # 切换为自动模式（优先打实战最佳策略，并自动测试 Top10 未实战策略）
 *   node strategy-cli.mjs status               # 查看当前机器人运行模式与选用策略
 *   node strategy-cli.mjs delete <策略ID>       # 手动删除策略（支持删除已实战的永久档案）
 *   node strategy-cli.mjs migrate [--from-key <key>]  # 手动把其它/最新版本的最强策略复制到当前版本未实战榜
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { computeVersionKey, describeVersion } from './version-key.mjs';
import {
  loadIndex, saveIndex, loadVersion, loadVersionByMeta, findStrategy,
  deleteStrategy, recordUntriedCandidates, VERSIONS_DIR, readJsonSafe,
} from './strategy-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = (args[0] || 'help').toLowerCase();
const rest = args.slice(1).filter(a => !a.startsWith('--'));
const argVal = (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

function readLocalMeta() {
  // 优先从本地 user-tuning.json 快速估算版本（与在线 meta 仅差 towers 快照；版本指纹 = 建筑 + 怪物/成长 + 规则源码哈希）
  const p = path.join(__dirname, 'user-tuning.json');
  if (fs.existsSync(p)) {
    try {
      const u = JSON.parse(fs.readFileSync(p, 'utf8'));
      const meta = {
        overrides: u.changes || {}, tierOverrides: u.tierChanges || {}, disabled: u.disabled || {},
        monsters: u.monsters || { overrides: {}, growth: {} },
      };
      return { meta, key: computeVersionKey(meta), label: describeVersion(meta) };
    } catch {}
  }
  const meta = { overrides: {}, tierOverrides: {}, disabled: {}, monsters: { overrides: {}, growth: {} } };
  return { meta, key: computeVersionKey(meta), label: describeVersion(meta) };
}

function formatShortId(id) { return (id || '').slice(0, 14); }

function printVersionDetail(doc, highlightId = null) {
  if (!doc) { console.log('该版本暂无策略库数据'); return; }
  console.log(`\n版本指纹: ${doc.versionKey}  (${doc.label || ''})`);
  console.log(`进化代数: ${doc.evolution?.generation || 0}，累计评估: ${doc.evolution?.totalEvaluated || 0}，历史最高仿真分: ${doc.evolution?.bestSimScoreEver || 0}`);

  console.log(`\n--- 未实战 Top ${doc.untried.length}/10（进化器持续更新，满 10 后只留最强）---`);
  if (!doc.untried.length) console.log('  （暂无未实战策略）');
  for (const [i, u] of doc.untried.entries()) {
    const mark = highlightId && u.id.startsWith(highlightId) ? ' [当前选用]' : '';
    const tp = u.genome.typeWeights || {};
    const disSet = new Set(Object.keys(doc.tuning?.disabled || {}));
    const topT = Object.entries(tp).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}${disSet.has(k) ? '(已禁用)' : ''}:${v}`).join(' ');
    console.log(`  #${String(i + 1).padStart(2)}  ID=${u.id}  仿真均波=${u.simAvgWave}(最低${u.simMinWave}波)  分=${u.simScore}  [墙${u.genome.wallPreset}阵/墙${u.genome.maxWalls} | 英雄目标Lv${u.genome.heroLevelTarget}]${mark}`);
    console.log(`      主力配比: ${topT} | ${u.name} | ${u.createdAt?.slice(0, 19).replace('T', ' ') || ''}`);
  }

  console.log(`\n--- 实战永久档案 ${doc.played.length} 个（永不自动删除，仅供手动 delete）---`);
  if (!doc.played.length) console.log('  （尚未有策略投入实战）');
  const sorted = doc.played.slice().sort((a, b) => (b.bestWave || 0) - (a.bestWave || 0));
  for (const p of sorted) {
    const mark = highlightId && p.id.startsWith(highlightId) ? ' [当前选用]' : '';
    console.log(`  ID=${p.id}  实战最佳波次=${p.bestWave || 0}波 (核心${p.bestCoreHp || 0}/150)  实战次数=${p.totalRuns || 0}  历史最高仿真分=${p.simScore || 0}${mark}`);
    console.log(`      名称: ${p.name} | 最近实战: ${p.lastResultAt ? p.lastResultAt.slice(0, 19).replace('T', ' ') : p.lastUsedAt?.slice(0, 19).replace('T', ' ') || '-'}`);
  }
}

function listVersionsAll() {
  if (!fs.existsSync(VERSIONS_DIR)) { console.log('暂无策略库'); return; }
  const files = fs.readdirSync(VERSIONS_DIR).filter(f => f.endsWith('.json'));
  console.log(`\n共记录 ${files.length} 个属性/启停版本：`);
  for (const f of files) {
    const d = readJsonSafe(path.join(VERSIONS_DIR, f));
    if (!d) continue;
    const bestPlayed = (d.played || []).reduce((m, p) => Math.max(m, p.bestWave || 0), 0);
    console.log(`  ${d.versionKey}  ${d.label || ''}\n     未实战榜 ${d.untried?.length || 0}/10 (榜一仿真最低 ${d.untried?.[0]?.simMinWave || '-'} 波) | 实战档案 ${d.played?.length || 0} 个 | 实战最高纪录 ${bestPlayed} 波`);
  }
}

async function main() {
  const local = readLocalMeta();
  const idx = loadIndex();

  if (cmd === 'help' || cmd === '-h' || cmd === '--help') {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].split('/**')[1]);
    return;
  }

  if (cmd === 'versions') {
    listVersionsAll();
    return;
  }

  if (cmd === 'list') {
    const verArg = argVal('version', 'current');
    if (verArg === 'all') {
      if (!fs.existsSync(VERSIONS_DIR)) return console.log('暂无策略库');
      for (const f of fs.readdirSync(VERSIONS_DIR).filter(f => f.endsWith('.json'))) {
        const d = readJsonSafe(path.join(VERSIONS_DIR, f));
        if (d) printVersionDetail(d, idx.selectedStrategyId);
      }
      return;
    }
    const doc = verArg === 'current' ? loadVersion(local.key, local.meta) : (() => {
      try { return loadVersion(verArg); } catch { return null; }
    })();
    printVersionDetail(doc, idx.selectedStrategyId);
    console.log('\n提示：用 node strategy-cli.mjs use <ID> 让机器人实战指定策略；auto 切回自动模式；delete <ID> 删除策略。');
    return;
  }

  if (cmd === 'status') {
    const curKey = idx.activeVersionKey || local.key;
    console.log(`当前运行模式: ${idx.mode === 'manual' ? '手动指定策略(manual)' : '自动模式(auto)'}`);
    console.log(`指定策略 ID: ${idx.selectedStrategyId || '(无)'}`);
    console.log(`最近活跃版本: ${curKey}`);
    console.log(`模式最后更新: ${idx.updatedAt}`);
    if (idx.selectedStrategyId) {
      const f = findStrategy(idx.selectedStrategyId);
      if (f) console.log(`策略详情: ${f.strategy.name} | 当前位于: ${f.inPlayed ? '实战永久档案' : '未实战 Top10'} | 所属版本: ${f.versionKey}`);
    }
    const doc = loadVersion(curKey, local.meta);
    printVersionDetail(doc, idx.selectedStrategyId);
    return;
  }

  if (cmd === 'use') {
    const idArg = rest[0];
    if (!idArg) {
      console.log('请提供策略 ID（可只给前几位），例如: node strategy-cli.mjs use u-1a2b');
      return;
    }
    let targetId = idArg;
    if (idArg === 'top' || idArg === '榜一') {
      const doc = loadVersion(local.key, local.meta);
      if (!doc.untried.length) { console.log('当前版本未实战 Top10 为空，请稍等进化器产出'); return; }
      targetId = doc.untried[0].id;
    }
    const found = findStrategy(targetId, null);
    if (!found) { console.log(`未找到策略 "${idArg}"，请先用 list 查看可用 ID`); return; }

    // 选中策略：机器人下次轮询（<=8秒）或本局结束后自动切入该策略并开启新局
    saveIndex({ mode: 'manual', selectedStrategyId: found.strategy.id, activeVersionKey: found.versionKey });
    console.log(`已指定策略 [${found.strategy.id}] (${found.strategy.name}) 投入实战！`);
    console.log(`  状态归属: ${found.inPlayed ? '实战永久档案' : '未实战 Top10（即将首次实战，会永久移入实战档案）'}`);
    if (found.versionKey !== local.key) {
      console.log(`  ⚠ 注意：该策略属于版本 ${found.versionKey}，当前本地建筑版本为 ${local.key}。`);
      console.log(`     机器人检测到版本不一致时会自动回退为当前版本的自动策略；若要实战它，请先把游戏建筑属性/启停恢复为该策略所属版本。`);
      console.log(`     如想在新版本下复用它的基因组，可执行: node strategy-cli.mjs migrate --from-key ${found.versionKey}`);
    } else {
      console.log(`  所属版本: ${found.versionKey}`);
    }
    console.log('  正在运行的 robot.mjs 会在 10 秒内收到切换指令并开始新对局。');
    return;
  }

  if (cmd === 'auto') {
    saveIndex({ mode: 'auto', selectedStrategyId: null });
    console.log('已切换为自动模式：机器人将使用当前属性版本下实战表现最强的策略冲击更高波次，并自动抽调未实战 Top10 中的新策略实战验证（实战过的策略永久保存在档案中）。');
    return;
  }

  if (cmd === 'delete') {
    const idArg = rest[0];
    if (!idArg) { console.log('请指定要删除的策略 ID，例如: node strategy-cli.mjs delete u-1a2b'); return; }
    const found = findStrategy(idArg);
    if (!found) { console.log(`未找到策略 "${idArg}"`); return; }
    const r = deleteStrategy(idArg);
    if (r.ok) {
      console.log(`已删除策略 [${r.deletedId}] (${r.name})（原位于${r.wasPlayed ? '实战永久档案' : '未实战 Top10'}）`);
      const idxNow = loadIndex();
      if (idxNow.selectedStrategyId === r.deletedId) {
        saveIndex({ mode: 'auto', selectedStrategyId: null });
        console.log('由于删除的是当前手动指定的策略，已自动切回 auto 模式。');
      }
    } else console.log(r.error);
    return;
  }

  if (cmd === 'migrate') {
    const fromKey = argVal('from-key', null);
    const targetMeta = local.meta;
    const targetDoc = loadVersionByMeta(targetMeta);
    const srcKey = fromKey || loadIndex().activeVersionKey || null;
    if (!srcKey) { console.log('请用 --from-key <版本key> 指定源版本'); return; }
    const srcDoc = loadVersion(srcKey);
    const cands = [
      ...srcDoc.untried.map(u => ({ ...u, origin: 'manual-migrate' })),
      ...srcDoc.played.slice().sort((a, b) => (b.bestWave || 0) - (a.bestWave || 0)).map(p => ({ ...p, simScore: Math.max(p.simScore || 0, (p.bestWave || 0) * 130 + 5000), origin: 'manual-migrate-played' })),
    ];
    const saved = recordUntriedCandidates(targetMeta, cands, {});
    console.log(`已从版本 ${srcDoc.versionKey} 迁移候选策略到当前版本 ${saved.versionKey} 的未实战 Top10（需经当前属性仿真评分）。当前未实战榜数量=${saved.untried.length}`);
    return;
  }

  console.log(`未知命令: ${cmd}。输入 node strategy-cli.mjs help 查看帮助。`);
}

main().catch(err => {
  console.error('执行失败:', err && err.message ? err.message : err);
  process.exit(1);
});
