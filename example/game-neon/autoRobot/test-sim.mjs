/**
 * 无头仿真测试入口（使用 v2 仿真引擎，与真实英雄自瞄/寻路/冲刺保持一致）
 * 用法：
 *   node test-sim.mjs [maxSeconds=4800] [maxWave=150] [策略ID或default]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSim } from './sim-engine.mjs';
import './brain.js';
import { findStrategy, loadVersionByMeta } from './strategy-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tuningFile = path.join(__dirname, 'user-tuning.json');
let userTuning = null;
if (fs.existsSync(tuningFile)) userTuning = JSON.parse(fs.readFileSync(tuningFile, 'utf8'));

const maxSec = Number(process.argv[2] || 4800);
const maxWave = Number(process.argv[3] || 150);
const sid = process.argv[4] || null;
let brainParams = {};
if (sid) {
  const f = findStrategy(sid);
  if (f) { brainParams = f.strategy.genome; console.log(`使用策略 [${f.strategy.id}] ${f.strategy.name}`); }
  else console.log(`未找到策略 ${sid}，使用默认参数`);
} else {
  // 默认用当前版本未实战榜一
  const doc = loadVersionByMeta({ overrides: userTuning?.changes || {}, tierOverrides: userTuning?.tierChanges || {}, disabled: userTuning?.disabled || {} });
  if (doc.untried[0]) { brainParams = doc.untried[0].genome; console.log(`未指定策略 ID，默认使用当前版本未实战榜一 [${doc.untried[0].id}]`); }
}

const sim = createSim({
  tuning: userTuning ? { changes: userTuning.changes || {}, tierChanges: userTuning.tierChanges || {}, disabled: userTuning.disabled || {} } : null,
  brainParams,
  seed: 12345,
});
const res = sim.run(maxSec, maxWave, {
  onWave: s => {
    if (s.wave <= 15 || s.wave % 5 === 0 || s.state !== 'playing') {
      console.log(`[SIM] t=${s.time}s wave=${s.wave} core=${s.coreHp}/${s.coreMax} heroLv=${s.heroLevel} 塔=${s.towers}(均Lv${s.avgLvl}) 击杀=${s.kills} 漏怪=${s.leaks}`);
    }
  },
});
console.log(`\n=== 仿真结束: state=${res.state} 到达波次=${res.wave} 核心=${res.coreHp}/${res.coreMax} 英雄Lv=${res.heroLevel} 塔均Lv=${res.avgLvl} 击杀=${res.kills} 漏怪=${res.leaks} 真实耗时=${(res.realMs / 1000).toFixed(1)}s ===`);
console.log('mix=', JSON.stringify(res.mix));
