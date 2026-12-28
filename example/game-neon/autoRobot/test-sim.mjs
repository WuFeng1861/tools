/**
 * 无头仿真入口（支持用户自定义建筑属性文件 user-tuning.json）
 * 用法：node test-sim.mjs [maxGameSeconds=600] [maxWave=60]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSim } from './sim-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tuningFile = path.join(__dirname, 'user-tuning.json');
let userTuning = null;
if (fs.existsSync(tuningFile)) {
  userTuning = JSON.parse(fs.readFileSync(tuningFile, 'utf8'));
}

const sim = createSim(userTuning ? {
  towerOverrides: userTuning.changes || null,
  tierOverrides: userTuning.tierChanges || null,
  disabled: userTuning.disabled || null,
} : {});

const maxSec = Number(process.argv[2] || 600);
const maxWave = Number(process.argv[3] || 60);
const res = sim.run(maxSec, maxWave, {
  onWave: s => {
    console.log(`[SIM] t=${s.time}s wave=${s.wave} core=${s.coreHp}/${s.coreMax} heroLv=${s.heroLevel} 塔=${s.towers}(均Lv${s.avgLvl}) 击杀=${s.kills} 漏怪=${s.leaks} mix=${JSON.stringify(s.mix)}`);
  },
});
console.log(`\n=== 仿真结束: state=${res.state} 到达波次=${res.wave} 核心=${res.coreHp}/${res.coreMax} 英雄Lv=${res.heroLevel} 击杀=${res.kills} 漏怪=${res.leaks} 真实耗时=${(res.realMs / 1000).toFixed(1)}s ===`);
