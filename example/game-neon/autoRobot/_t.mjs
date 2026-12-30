import fs from 'node:fs';
import { createSim } from './sim-engine.mjs';
import './brain.js';

const t = JSON.parse(fs.readFileSync('./user-tuning.json', 'utf8'));
for (const g of [0, 1, 2, 3, 4]) {
  const gen = globalThis.NeonBrain.SEED_GENOMES[g].genome;
  const ws = [], ms = [];
  for (const seed of [101, 202]) {
    const sim = createSim({ towerOverrides: t.changes, tierOverrides: t.tierChanges, disabled: t.disabled, brainParams: gen, seed });
    const r = sim.run(7200, 150, { maxRealMs: 20000 });
    ws.push(r.wave); ms.push(r.realMs);
  }
  console.log(`${g} ${globalThis.NeonBrain.SEED_GENOMES[g].name}: waves=${ws} ms=${ms}`);
}
