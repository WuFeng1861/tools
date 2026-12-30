import { parentPort } from 'node:worker_threads';
import { createSim } from './sim-engine.mjs';

parentPort.on('message', (msg) => {
  if (!msg || msg.type !== 'eval') return;
  const { id, tuning, genome, seeds, maxWave, maxSeconds, maxRealMs } = msg;
  const waves = [], details = [];
  let totalScore = 0;
  try {
    for (const seed of seeds) {
      const sim = createSim({
        tuning: tuning || null,
        brainParams: genome || {},
        seed,
        decisionInterval: 0.65,
      });
      const r = sim.run(maxSeconds || 5400, maxWave || 200, { maxRealMs: maxRealMs || 14000 });
      waves.push(r.wave);
      const alive = r.state === 'playing';
      // 单局分数：波次主指标 + 稳定性/核心血量/存活奖励
      const score = r.wave * 120 + (alive ? 6000 : 0) + (r.coreHp / Math.max(1, r.coreMax)) * 500;
      totalScore += score;
      details.push({ wave: r.wave, state: r.state, coreHp: r.coreHp, coreMax: r.coreMax, heroLevel: r.heroLevel, avgLvl: r.avgLvl, time: r.time, ms: r.realMs, wallTimeout: !!r.timedOutByWallClock });
    }
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
    return;
  }
  const avgWave = waves.reduce((a, b) => a + b, 0) / Math.max(1, waves.length);
  const minWave = Math.min(...waves);
  // 综合适应度：均值为主、最差种子保底占权（避免靠运气单局冲高），存活核心血量微奖励
  const fitness = avgWave * 100 + minWave * 55 + (details.reduce((s, d) => s + (d.state === 'playing' ? 8000 : 0) + (d.coreHp / Math.max(1, d.coreMax)) * 300, 0) / Math.max(1, details.length));
  parentPort.postMessage({
    id,
    ok: true,
    simScore: Math.round(fitness),
    simAvgWave: Math.round(avgWave * 10) / 10,
    simMinWave: minWave,
    simWaves: waves,
    wallTimeout: details.some(d => d.wallTimeout),
    details,
  });
});
