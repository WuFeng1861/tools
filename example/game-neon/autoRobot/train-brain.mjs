/**
 * 策略训练脚本（读取当前游戏同步的 user-tuning.json 属性与禁用设置）
 * 用游戏真实代码无头仿真对比候选参数，最优结果保存到 trained-config.json 供 robot.mjs 自动加载。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSim } from './sim-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tuningFile = path.join(__dirname, 'user-tuning.json');
const outFile = path.join(__dirname, 'trained-config.json');

const args = process.argv.slice(2);
const ROUNDS = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 2);
const SIM_SECONDS = Number(process.env.SIM_SECONDS || 10800);
const SIM_MAX_WAVE = Number(process.env.SIM_MAX_WAVE || 200);

const tuning = fs.existsSync(tuningFile) ? JSON.parse(fs.readFileSync(tuningFile, 'utf8')) : {};
const disabled = tuning.disabled || {};

function evalParams(p) {
  const sim = createSim({
    towerOverrides: tuning.changes || null,
    tierOverrides: tuning.tierChanges || null,
    disabled,
    brainParams: p,
  });
  const r = sim.run(SIM_SECONDS, SIM_MAX_WAVE);
  const score = (r.state === 'playing' ? 25000 : 0) + r.wave * 180 + (r.coreHp / Math.max(1, r.coreMax)) * 4000 + Math.min(5000, r.kills * 0.2);
  return { score, r };
}

// 候选思路：不同导弹/激光/特斯拉配比与升级预算占比（裂解在用户削弱的属性下由大脑自适应决定是否使用）
const basePool = [
  { name: '默认自适应', p: {} },
  { name: '导弹激光并重', p: { upgradeSpendRatio: 0.65, typeMultipliers: { missile: 1.3, laser: 1.3 } } },
  { name: '重导弹群伤', p: { upgradeSpendRatio: 0.6, typeMultipliers: { missile: 1.6, laser: 1.0 } } },
  { name: '重激光穿甲', p: { upgradeSpendRatio: 0.65, typeMultipliers: { missile: 1.0, laser: 1.6 } } },
  { name: '高升级密集', p: { upgradeSpendRatio: 0.75, typeMultipliers: { missile: 1.2, laser: 1.2 } } },
  { name: '重特斯拉连锁', p: { upgradeSpendRatio: 0.65, typeMultipliers: { missile: 1.2, laser: 1.2 } } },
];

let best = null;
let seed = 20261229;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const history = [];

for (let round = 0; round < ROUNDS; round++) {
  const list = [];
  if (round === 0) list.push(...basePool);
  else {
    const top = history.slice().sort((a, b) => b.score - a.score).slice(0, 3);
    for (const h of top) {
      for (let k = 0; k < 3; k++) {
        const p = JSON.parse(JSON.stringify(h.p));
        p.upgradeSpendRatio = Number(Math.max(0.4, Math.min(0.85, (p.upgradeSpendRatio || 0.6) + (rnd() - 0.5) * 0.14)).toFixed(2));
        p.typeMultipliers = p.typeMultipliers || {};
        for (const key of ['missile', 'laser']) p.typeMultipliers[key] = Number(Math.max(0.4, Math.min(2.2, (p.typeMultipliers[key] || 1) * (0.8 + rnd() * 0.4))).toFixed(2));
        list.push({ name: `进化R${round}-${k}`, p });
      }
    }
  }
  console.log(`\n=== 训练轮次 ${round + 1}/${ROUNDS}（最长仿真 ${SIM_SECONDS}s / 上限 ${SIM_MAX_WAVE} 波）===`);
  for (const item of list) {
    const t0 = Date.now();
    const { score, r } = evalParams(item.p);
    console.log(`[${item.name}] 得分=${score.toFixed(0)} ${r.state} 波次=${r.wave} 核心=${r.coreHp}/${r.coreMax} 英雄Lv=${r.heroLevel} 塔均Lv=${r.avgLvl} 击杀=${r.kills} 耗时=${((Date.now() - t0) / 1000).toFixed(1)}s mix=${JSON.stringify(r.mix)}`);
    history.push({ name: item.name, p: item.p, score });
    if (!best || score > best.score) best = { score, p: item.p, name: item.name, r };
  }
}

const result = {
  trainedAt: new Date().toISOString(),
  basedOnTuning: tuning,
  bestScore: Math.round(best.score),
  bestName: best.name,
  bestParams: best.p,
  summary: { state: best.r.state, wave: best.r.wave, coreHp: best.r.coreHp, coreMax: best.r.coreMax, heroLevel: best.r.heroLevel, avgLvl: best.r.avgLvl, kills: best.r.kills },
};
fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
console.log(`\n>>> 训练完成！最优 [${best.name}] 波次=${best.r.wave} 核心=${best.r.coreHp} 英雄Lv=${best.r.heroLevel} -> ${outFile}`);
