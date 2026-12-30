/**
 * 从 strategies-transfer*.zip 恢复训练数据（零第三方依赖，Node 18+）
 *
 * 用法：
 *   node restore-strategies.mjs            # 自动找目录下最新的 zip 并替换
 *   node restore-strategies.mjs --dry-run  # 只检查、预览，不改动任何文件
 *   node restore-strategies.mjs --zip xxx.zip
 *
 * 行为：
 *   1. 在脚本所在目录查找 strategies-transfer*.zip（多个时取修改时间最新的）
 *   2. 校验 zip 内容（防路径穿越 + 仅允许策略数据白名单）
 *   3. 自动备份本机现有 strategies/ 与 trained-config.json、user-tuning.json
 *   4. 用 zip 内的文件覆盖同名文件（不会删除备份、也不会动其它无关文件）
 *
 * 注意：执行前请先双击 stop-evolve.bat 并关闭 robot.mjs，避免进程回写覆盖。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ZIP_PREFIX = /^strategies-transfer.*\.zip$/i;
const DRY_RUN = process.argv.includes('--dry-run');
const zipArgIndex = process.argv.indexOf('--zip');
const EXPLICIT_ZIP = zipArgIndex >= 0 ? process.argv[zipArgIndex + 1] : null;

// ---------------- CRC32 ----------------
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

// ---------------- 最小 ZIP 读取器（store / deflate） ----------------
function readZip(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 22) throw new Error('文件过小，不是有效的 zip');

  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('找不到 ZIP 结尾标记（EOCD），文件可能损坏或不完整');

  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) throw new Error('ZIP 中央目录越界，文件可能损坏');

  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error(`ZIP 中央目录第 ${i + 1} 项无效`);
    }
    const method = buf.readUInt16LE(p + 10);
    const expectedCrc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`ZIP 条目 ${name} 的本地头损坏`);
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) throw new Error(`ZIP 条目 ${name} 数据越界`);

    const comp = buf.subarray(dataStart, dataEnd);
    let raw;
    if (method === 0) raw = comp;
    else if (method === 8) raw = zlib.inflateRawSync(comp);
    else throw new Error(`ZIP 条目 ${name} 使用不支持的压缩方式 ${method}`);

    if (raw.length !== uncompSize || crc32(raw) !== expectedCrc) {
      throw new Error(`ZIP 条目 ${name} 校验失败（CRC/长度不匹配）`);
    }
    entries.set(name, raw);
  }
  return entries;
}

// ---------------- 安全校验 ----------------
function safeRelPath(name) {
  if (!name || name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) return false;
  const norm = name.replace(/\\/g, '/');
  if (norm.includes('\0')) return false;
  const parts = norm.split('/');
  if (parts.some(seg => seg === '' || seg === '.' || seg === '..')) return false;
  // 白名单：只接受策略数据目录与两个配置文件（清单文件仅读取不落盘）
  const allowed = norm === 'trained-config.json' || norm === 'user-tuning.json' || norm.startsWith('strategies/');
  return allowed;
}

function timestamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function writeAtomic(dest, data) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, data);
  try {
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    fs.renameSync(tmp, dest);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

// ---------------- 主流程 ----------------
function main() {
  let zipPath = null;
  if (EXPLICIT_ZIP) {
    const candidate = path.isAbsolute(EXPLICIT_ZIP) ? EXPLICIT_ZIP : path.join(ROOT, EXPLICIT_ZIP);
    if (!fs.existsSync(candidate)) {
      console.error(`错误：找不到指定的 zip：${candidate}`);
      process.exit(1);
    }
    zipPath = candidate;
  } else {
    const candidates = fs.existsSync(ROOT)
      ? fs.readdirSync(ROOT)
          .filter(f => ZIP_PREFIX.test(f))
          .map(f => ({ full: path.join(ROOT, f), mtime: fs.statSync(path.join(ROOT, f)).mtimeMs }))
          .sort((a, b) => b.mtime - a.mtime)
      : [];
    if (!candidates.length) {
      console.error(`错误：${ROOT} 下没有找到 strategies-transfer*.zip`);
      console.error('请把源电脑打包生成的 strategies-transfer.zip 放到 autoRobot 目录后再运行本脚本。');
      process.exit(1);
    }
    zipPath = candidates[0].full;
  }

  console.log(`发现压缩包：${zipPath}`);
  const entries = readZip(zipPath);
  console.log(`包内共 ${entries.size} 个文件，校验通过`);

  const manifestRaw = entries.get('_transfer-manifest.json');
  let manifest = null;
  if (manifestRaw) {
    try { manifest = JSON.parse(manifestRaw.toString('utf8')); } catch { /* ignore */ }
  }
  if (manifest) {
    console.log(`来源：${manifest.host || '未知主机'} / ${manifest.user || '未知用户'} @ ${manifest.createdAt}`);
    if (Array.isArray(manifest.summary)) {
      for (const s of manifest.summary) {
        console.log(`  版本 ${s.versionKey}：第 ${s.generation} 代 | 最高仿真分 ${s.bestSimScoreEver} | 未实战 ${s.untriedCount} | 实战档案 ${s.playedCount}`);
      }
    }
  }

  const toRestore = [...entries.entries()]
    .filter(([name]) => name !== '_transfer-manifest.json')
    .sort((a, b) => a[0].localeCompare(b[0]));

  for (const [name] of toRestore) {
    if (!safeRelPath(name)) {
      console.error(`错误：包内存在不允许的路径，已中止：${name}`);
      process.exit(1);
    }
  }
  if (!toRestore.length) {
    console.error('错误：包内没有可恢复的策略数据文件');
    process.exit(1);
  }

  console.log('\n将替换以下文件：');
  for (const [name, data] of toRestore) console.log(`  ${name}  (${(data.length / 1024).toFixed(1)} KB)`);

  if (DRY_RUN) {
    console.log('\n--dry-run：未改动任何文件。');
    return;
  }

  // 备份现有数据
  let backupDir = path.join(ROOT, `strategies.backup-${timestamp()}`);
  let n = 1;
  while (fs.existsSync(backupDir)) backupDir = path.join(ROOT, `strategies.backup-${timestamp()}-${n++}`);
  fs.mkdirSync(backupDir, { recursive: true });
  const srcStrategies = path.join(ROOT, 'strategies');
  if (fs.existsSync(srcStrategies)) fs.cpSync(srcStrategies, path.join(backupDir, 'strategies'), { recursive: true, force: true });
  for (const f of ['trained-config.json', 'user-tuning.json']) {
    const full = path.join(ROOT, f);
    if (fs.existsSync(full)) fs.copyFileSync(full, path.join(backupDir, f));
  }
  console.log(`\n已备份本机原数据到：${backupDir}`);

  // 覆盖写入
  let replaced = 0;
  for (const [name, data] of toRestore) {
    writeAtomic(path.join(ROOT, ...name.split('/')), data);
    replaced++;
  }
  console.log(`已替换 ${replaced} 个文件。`);

  const activeKey = manifest?.activeVersionKey;
  console.log('\n验证命令（注意离线 list 可能显示其它版本，请带 --version）：');
  if (activeKey) console.log(`  node strategy-cli.mjs list --version ${activeKey}`);
  console.log('  node strategy-cli.mjs versions');
  console.log('\n下一步：先打开游戏页面让桥接在线，再启动进化器/机器人；确认无误后可删除备份目录。');
}

main();
