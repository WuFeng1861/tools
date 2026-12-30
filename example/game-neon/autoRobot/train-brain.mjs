/**
 * 兼容入口：调用新一代多核进化器跑一次有限代数的进化并写入策略库与 trained-config.json
 * 推荐日常使用常驻进化器：node evolve.mjs（或使用 start-evolve.bat）
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const ri = args.indexOf('--rounds');
const rounds = ri >= 0 && args[ri + 1] ? Number(args[ri + 1]) : 3;

const r = spawnSync(process.execPath, [path.join(__dirname, 'evolve.mjs'), '--once', '--gens', String(rounds), ...args.filter((a, i) => i !== ri && i !== ri + 1)], {
  stdio: 'inherit', cwd: __dirname,
});
process.exit(r.status ?? 0);
