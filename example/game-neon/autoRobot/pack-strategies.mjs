/**
 * 打包当前电脑的训练数据为 strategies-transfer.zip（零第三方依赖，Node 18+）
 *
 * 用法：node pack-strategies.mjs [--with-logs]
 * 产物：autoRobot/strategies-transfer.zip
 *
 * 打包内容：
 *   strategies/**                 版本策略库（versions/<key>.json、index.json、elite-pool.json、live-battle.json）
 *   trained-config.json           兼容旧启动器的最优参数副本
 *   user-tuning.json              建筑/怪物属性快照
 *   _transfer-manifest.json       包内清单与进化摘要（供恢复脚本校验展示）
 * 默认排除 evolve.log / evolve.err.log 等纯日志，加 --with-logs 可一并打包。
 *
 * 注意：打包前建议先双击 stop-evolve.bat 并关闭 robot.mjs，避免边写边打包。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ZIP_FILE = path.join(ROOT, 'strategies-transfer.zip');
const WITH_LOGS = process.argv.includes('--with-logs');
const EXCLUDE_NAMES = new Set(['evolve.log', 'evolve.err.log']);
const EXCLUDE_EXT = new Set(['.tmp']);

// ---------------- CRC32 / DOS 时间 ----------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(d) {
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
  const date = (((Math.max(1980, d.getFullYear()) - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}

// ---------------- 最小 ZIP 写入器（deflate / store, UTF-8 文件名） ----------------
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { time, date } = dosDateTime(new Date());

  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const raw = e.data;
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);        // version needed
    lh.writeUInt16LE(0x0800, 6);    // UTF-8 flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, name, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);        // version made by
    ch.writeUInt16LE(20, 6);        // version needed
    ch.writeUInt16LE(0x0800, 8);    // UTF-8 flag
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30);        // extra len
    ch.writeUInt16LE(0, 32);        // comment len
    ch.writeUInt16LE(0, 34);        // disk start
    ch.writeUInt16LE(0, 36);        // internal attr
    ch.writeUInt32LE(0, 38);        // external attr
    ch.writeUInt32LE(offset, 42);   // local header offset
    centralParts.push(ch, name);

    offset += lh.length + name.length + data.length;
  }

  const central = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, central, eocd]);
}

// ---------------- 收集待打包文件 ----------------
function collectFiles() {
  const list = [];
  const strategiesDir = path.join(ROOT, 'strategies');

  function walk(dir, relPrefix) {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      if (st.isDirectory()) {
        walk(full, rel);
      } else if (st.isFile()) {
        if (!WITH_LOGS && EXCLUDE_NAMES.has(name)) continue;
        if (EXCLUDE_EXT.has(path.extname(name).toLowerCase())) continue;
        list.push({ name: rel, data: fs.readFileSync(full) });
      }
    }
  }
  walk(strategiesDir, 'strategies');

  for (const f of ['trained-config.json', 'user-tuning.json']) {
    const full = path.join(ROOT, f);
    if (fs.existsSync(full)) list.push({ name: f, data: fs.readFileSync(full) });
  }
  return list;
}

function buildSummary() {
  const versionsDir = path.join(ROOT, 'strategies', 'versions');
  const summary = [];
  if (!fs.existsSync(versionsDir)) return summary;
  for (const f of fs.readdirSync(versionsDir).filter(x => x.endsWith('.json')).sort()) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(versionsDir, f), 'utf8'));
      const untried = Array.isArray(d.untried) ? d.untried : [];
      const played = Array.isArray(d.played) ? d.played : [];
      summary.push({
        versionKey: d.versionKey || f.replace(/\.json$/, ''),
        generation: d.evolution?.generation ?? 0,
        bestSimScoreEver: d.evolution?.bestSimScoreEver ?? 0,
        topUntriedScore: untried.reduce((m, s) => Math.max(m, s?.simScore || 0), 0),
        untriedCount: untried.length,
        playedCount: played.length,
      });
    } catch { /* 忽略损坏的单个版本文件 */ }
  }
  return summary;
}

// ---------------- 主流程 ----------------
function main() {
  const files = collectFiles();
  if (!files.some(f => f.name.startsWith('strategies/'))) {
    console.error('错误：未找到 strategies/ 目录或其中的策略文件，请确认脚本放在 autoRobot 目录下运行。');
    process.exit(1);
  }

  const manifest = {
    format: 'game-neon-autoRobot-transfer-v1',
    createdAt: new Date().toISOString(),
    host: os.hostname(),
    user: os.userInfo().username,
    activeVersionKey: (() => {
      try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'strategies', 'index.json'), 'utf8')).activeVersionKey; }
      catch { return null; }
    })(),
    summary: buildSummary(),
    files: files.map(f => ({ path: f.name, size: f.data.length })),
  };

  files.push({ name: '_transfer-manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });
  const zip = buildZip(files);
  fs.writeFileSync(ZIP_FILE, zip);

  console.log(`已打包：${ZIP_FILE} (${(zip.length / 1024).toFixed(1)} KB，共 ${files.length} 个文件)`);
  if (manifest.summary.length) {
    console.log('包内版本摘要：');
    for (const s of manifest.summary) {
      console.log(`  ${s.versionKey}  第 ${s.generation} 代 | 历史最高仿真分 ${s.bestSimScoreEver} | 未实战 ${s.untriedCount} 个 | 实战档案 ${s.playedCount} 个`);
    }
  }
  console.log('\n下一步：先把本机的 evolve.mjs / robot.mjs 停掉，再把 strategies-transfer.zip 拷到目标电脑的 autoRobot 目录，');
  console.log('        在目标电脑执行：node restore-strategies.mjs');
}

main();
