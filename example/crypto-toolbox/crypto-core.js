"use strict";

const crypto = require("node:crypto");
const { desCrypt, rc4Crypt } = require("./legacy-crypto");

const AVAILABLE_HASHES = new Set(crypto.getHashes().map((h) => h.toLowerCase()));
const AVAILABLE_CIPHERS = new Set(crypto.getCiphers().map((c) => c.toLowerCase()));

// ---------------------------------------------------------------------------
// 输入输出编解码
// ---------------------------------------------------------------------------
function cleanHex(str) {
  return String(str)
    .replace(/0x/gi, "")
    .replace(/\\x/gi, "")
    .replace(/[,;|:\s_-]/g, "");
}

function parseData(text = "", format = "utf8") {
  const str = String(text ?? "");
  switch (format) {
    case "utf8":
    case "text":
      return Buffer.from(str, "utf8");
    case "ascii":
      return Buffer.from(str, "latin1");
    case "hex":
    case "hexSpaced": {
      const hex = cleanHex(str);
      if (hex.length % 2 !== 0) throw new Error("Hex 字符串长度必须为偶数（每 2 个十六进制字符表示 1 字节）");
      if (!/^[0-9a-f]*$/i.test(hex)) throw new Error("Hex 中包含非十六进制字符（仅允许 0-9、a-f）");
      return Buffer.from(hex, "hex");
    }
    case "base64": {
      const b64 = str.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw new Error("Base64 格式无效");
      return Buffer.from(b64, "base64");
    }
    case "base64url":
      return Buffer.from(str.replace(/\s+/g, ""), "base64url");
    case "base32":
      return base32Decode(str);
    case "base58":
      return base58Decode(str);
    default:
      throw new Error("不支持的编码格式：" + format);
  }
}

function formatData(buf, format = "utf8", opts = {}) {
  switch (format) {
    case "utf8":
    case "text":
      return buf.toString("utf8");
    case "ascii":
      return buf.toString("latin1");
    case "hex":
      return buf.toString("hex");
    case "hexUpper":
      return buf.toString("hex").toUpperCase();
    case "hexSpaced": {
      const hex = buf.toString("hex");
      const step = Number(opts.groupSize) || 2;
      return (hex.match(new RegExp(`.{1,${step}}`, "g")) || []).join(" ");
    }
    case "base64":
      return buf.toString("base64");
    case "base64url":
      return buf.toString("base64url");
    case "base32":
      return base32Encode(buf);
    case "base58":
      return base58Encode(buf);
    default:
      throw new Error("不支持的输出编码：" + format);
  }
}

// Base32 (RFC 4648)
const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  while (out.length % 8 !== 0) out += "=";
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, "").replace(/=+$/, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Base32 中包含非法字符：" + ch);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// Base58 (Bitcoin alphabet)
const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Encode(buf) {
  let n = 0n;
  for (const b of buf) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58_ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of buf) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || (buf.length ? "" : "");
}
function base58Decode(str) {
  const clean = String(str).replace(/\s+/g, "");
  let n = 0n;
  for (const ch of clean) {
    const idx = B58_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("Base58 中包含非法字符：" + ch);
    n = n * 58n + BigInt(idx);
  }
  const hex = n.toString(16);
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
  let zeros = 0;
  for (const ch of clean) {
    if (ch === "1") zeros++;
    else break;
  }
  return Buffer.concat([Buffer.alloc(zeros), body]);
}

// ---------------------------------------------------------------------------
// 哈希与 MAC
// ---------------------------------------------------------------------------
const HASH_GROUPS = [
  { group: "常用摘要", items: [
    { id: "md5", name: "MD5", bits: 128, note: "已不推荐用于安全场景" },
    { id: "sha1", name: "SHA-1", bits: 160, note: "已不推荐用于安全场景" },
    { id: "sha224", name: "SHA-224", bits: 224 },
    { id: "sha256", name: "SHA-256", bits: 256 },
    { id: "sha384", name: "SHA-384", bits: 384 },
    { id: "sha512", name: "SHA-512", bits: 512 },
    { id: "sha512-224", name: "SHA-512/224", bits: 224 },
    { id: "sha512-256", name: "SHA-512/256", bits: 256 },
  ]},
  { group: "SHA-3 / Keccak", items: [
    { id: "sha3-224", name: "SHA3-224", bits: 224 },
    { id: "sha3-256", name: "SHA3-256", bits: 256 },
    { id: "sha3-384", name: "SHA3-384", bits: 384 },
    { id: "sha3-512", name: "SHA3-512", bits: 512 },
    { id: "shake128", name: "SHAKE-128", bits: 128, xof: true },
    { id: "shake256", name: "SHAKE-256", bits: 256, xof: true },
    { id: "keccak-256", name: "Keccak-256（以太坊）", bits: 256 },
    { id: "keccak-512", name: "Keccak-512", bits: 512 },
  ]},
  { group: "国密与其他", items: [
    { id: "sm3", name: "SM3（国密）", bits: 256 },
    { id: "ripemd160", name: "RIPEMD-160", bits: 160 },
    { id: "blake2b512", name: "BLAKE2b-512", bits: 512 },
    { id: "blake2s256", name: "BLAKE2s-256", bits: 256 },
    { id: "md4", name: "MD4", bits: 128, note: "依赖 OpenSSL legacy 支持" },
    { id: "whirlpool", name: "Whirlpool", bits: 512, note: "依赖 OpenSSL legacy 支持" },
  ]},
];

function resolveHashId(id) {
  const map = {
    "sha-1": "sha1", "sha-224": "sha224", "sha-256": "sha256", "sha-384": "sha384", "sha-512": "sha512",
    "sha3-224": "sha3-224", "sha3-256": "sha3-256", "sha3-384": "sha3-384", "sha3-512": "sha3-512",
    "shake-128": "shake128", "shake-256": "shake256", "keccak256": "keccak-256", "keccak512": "keccak-512",
    "ripemd-160": "ripemd160", "rmd160": "ripemd160", "blake2b-512": "blake2b512", "blake2s-256": "blake2s256",
  };
  return map[String(id).toLowerCase()] || String(id).toLowerCase();
}

function catalogHashGroups() {
  return HASH_GROUPS.map((g) => ({
    group: g.group,
    items: g.items.filter((item) => AVAILABLE_HASHES.has(resolveHashId(item.id))),
  })).filter((g) => g.items.length);
}

function computeDigest(algId, dataBuf, hmacKeyBuf, outputLengthBytes) {
  const alg = resolveHashId(algId);
  if (!AVAILABLE_HASHES.has(alg)) throw new Error(`当前运行时不支持摘要算法 ${algId}`);
  const xof = alg === "shake128" || alg === "shake256";
  const opts = xof ? { outputLength: Math.min(Math.max(Number(outputLengthBytes) || 16, 1), 1024) } : {};
  if (hmacKeyBuf !== null && hmacKeyBuf !== undefined) {
    if (xof) throw new Error("SHAKE 不支持 HMAC，请改用普通 SHA-3 算法");
    const h = crypto.createHmac(alg, hmacKeyBuf);
    h.update(dataBuf);
    return h.digest();
  }
  const h = crypto.createHash(alg, opts);
  h.update(dataBuf);
  return h.digest();
}

function doHash(params) {
  const data = parseData(params.data, params.dataFormat || "utf8");
  const useHmac = params.mode === "hmac" || (params.key !== undefined && params.key !== "" && params.mode !== "hash");
  const keyBuf = useHmac ? parseData(params.key || "", params.keyFormat || "utf8") : null;
  const outFormat = params.outputFormat || "hex";
  const buf = computeDigest(params.algorithm || "sha256", data, keyBuf, params.outputLength);
  return { result: formatData(buf, outFormat), hex: buf.toString("hex"), bytes: buf.length, algorithm: params.algorithm, hmac: !!keyBuf };
}

function doMultiHash(params) {
  const data = parseData(params.data, params.dataFormat || "utf8");
  const algorithms = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512", "sha3-256", "sha3-512", "sm3", "ripemd160", "blake2b512", "keccak-256"];
  const rows = [];
  for (const alg of algorithms) {
    if (!AVAILABLE_HASHES.has(alg)) continue;
    const buf = computeDigest(alg, data, null);
    rows.push({ algorithm: alg, name: (HASH_GROUPS.flatMap((g) => g.items).find((i) => i.id === alg) || {}).name || alg, hex: buf.toString("hex"), bytes: buf.length });
  }
  return { rows, bytes: data.length };
}

// ---------------------------------------------------------------------------
// 对称加密目录
// ---------------------------------------------------------------------------
const SYMMETRIC_CATALOG = [
  { family: "AES", label: "AES（高级加密标准）", bits: [128, 192, 256], modes: ["cbc", "ecb", "cfb", "ofb", "ctr", "gcm", "ccm", "ocb"], engine: "openssl", note: "最通用；安全场景优先 GCM，传统兼容用 CBC" },
  { family: "SM4", label: "SM4（国密分组密码）", bits: [128], modes: ["cbc", "ecb", "cfb", "ofb", "ctr", "gcm", "ccm"], engine: "openssl", note: "中国国家商用密码标准，密钥固定 128 位" },
  { family: "CHACHA20", label: "ChaCha20 / ChaCha20-Poly1305", bits: [256], modes: ["stream", "poly1305"], engine: "openssl", note: "现代高性能流密码；Poly1305 模式自带完整性校验" },
  { family: "CAMELLIA", label: "Camellia", bits: [128, 192, 256], modes: ["cbc", "ecb", "cfb", "ofb", "ctr"], engine: "openssl" },
  { family: "ARIA", label: "ARIA（韩国标准）", bits: [128, 192, 256], modes: ["cbc", "ecb", "cfb", "ofb", "ctr", "gcm"], engine: "openssl" },
  { family: "3DES", label: "3DES / Triple DES", bits: [192, 128], modes: ["cbc", "ecb", "cfb", "ofb"], engine: "openssl-3des", note: "兼容旧系统；128 位表示双密钥 3DES（K1=K3）" },
  { family: "DES", label: "DES（数据加密标准）", bits: [64], modes: ["cbc", "ecb", "cfb", "ofb", "ctr"], engine: "js-des", note: "8 字节密钥（有效 56 位），已过时，仅供兼容测试" },
  { family: "RC4", label: "RC4 流密码", bits: [8, 128, 256], bitsCustom: true, modes: ["stream"], engine: "js-rc4", note: "可变长密钥（1~256 字节），已过时，仅供兼容" },
];

const MODE_LABELS = {
  cbc: "CBC（密码分组链接）", ecb: "ECB（电子密码本，不推荐）", cfb: "CFB（密文反馈）", ofb: "OFB（输出反馈）",
  ctr: "CTR（计数器）", gcm: "GCM（认证加密 AEAD）", ccm: "CCM（认证加密 AEAD）", ocb: "OCB（认证加密 AEAD）",
  stream: "Stream（流密码）", poly1305: "ChaCha20-Poly1305（AEAD）",
};

function catalogSymmetric() {
  const ivSizes = { cbc: 16, ecb: 0, cfb: 16, ofb: 16, ctr: 16, gcm: 12, ccm: 12, ocb: 12, stream: 12, poly1305: 12 };
  return SYMMETRIC_CATALOG.map((fam) => {
    const variants = [];
    for (const bits of fam.bits) {
      for (const mode of fam.modes) {
        let available = true;
        let nodeCipher = null;
        let keyBytes = bits / 8;
        let ivBytes = ivSizes[mode] ?? 0;
        let aead = ["gcm", "ccm", "ocb"].includes(mode) || mode === "poly1305";

        if (fam.family === "AES") nodeCipher = `aes-${bits}-${mode}`;
        else if (fam.family === "SM4") nodeCipher = `sm4-${mode}`;
        else if (fam.family === "CAMELLIA") nodeCipher = `camellia-${bits}-${mode}`;
        else if (fam.family === "ARIA") nodeCipher = `aria-${bits}-${mode}`;
        else if (fam.family === "CHACHA20") {
          nodeCipher = mode === "poly1305" ? "chacha20-poly1305" : "chacha20";
          ivBytes = mode === "poly1305" ? 12 : 16;
        } else if (fam.family === "3DES") {
          nodeCipher = bits === 192 ? `des-ede3-${mode}` : `des-ede-${mode}`;
          ivBytes = mode === "ecb" ? 0 : 8;
          if (!AVAILABLE_CIPHERS.has(nodeCipher)) available = false;
        } else if (fam.family === "DES") {
          nodeCipher = `des-${bits}-${mode}`;
          keyBytes = 8;
          ivBytes = mode === "ecb" ? 0 : 8;
          if (mode === "ctr") ivBytes = 8;
        } else if (fam.family === "RC4") {
          nodeCipher = "rc4";
          keyBytes = 16;
          ivBytes = 0;
        }

        if (nodeCipher && fam.engine.startsWith("openssl")) {
          if (!AVAILABLE_CIPHERS.has(nodeCipher.toLowerCase())) available = false;
        }
        // AES-CCM 等部分模式在个别构建下受限
        variants.push({
          id: `${fam.family.toLowerCase()}-${bits}-${mode}`,
          label: fam.family === "RC4" ? "RC4" : fam.family === "CHACHA20" ? (mode === "poly1305" ? "ChaCha20-Poly1305" : "ChaCha20") : `${fam.family === "3DES" ? (bits === 128 ? "2-key 3DES" : "3DES") : fam.label.split("（")[0]} ${bits} · ${mode.toUpperCase()}`,
          family: fam.family, bits, mode, keyBytes, ivBytes, aead,
          aeadTagBytes: mode === "gcm" || mode === "poly1305" ? 16 : mode === "ccm" || mode === "ocb" ? 16 : 0,
          modeLabel: MODE_LABELS[mode] || mode,
          nodeCipher, engine: fam.engine, available,
        });
      }
    }
    return { family: fam.family, label: fam.label, note: fam.note, variants: variants.filter((v) => v.available) };
  }).filter((g) => g.variants.length);
}

function findVariant(variantId) {
  for (const group of catalogSymmetric()) {
    const found = group.variants.find((v) => v.id === variantId);
    if (found) return found;
  }
  throw new Error("未找到加密算法或当前环境不支持：" + variantId);
}

// PBKDF2 派生密钥（带盐）
function deriveKey(passwordBuf, saltBuf, keyLen, iterations = 100000) {
  return crypto.pbkdf2Sync(passwordBuf, saltBuf, Math.min(Math.max(iterations, 1000), 2000000), keyLen, "sha256");
}

// 自包含封装格式：magic 'CTB1'(4B) + flags(1B) + saltLen(1B) + ivLen(1B) + tagLen(2B BE) + salt + iv + tag + data
const MAGIC = Buffer.from("CTB1", "ascii");
function packEnvelope({ salt, iv, tag, data }) {
  const s = salt || Buffer.alloc(0), i = iv || Buffer.alloc(0), t = tag || Buffer.alloc(0);
  const flags = (s.length ? 1 : 0) | (t.length ? 2 : 0);
  const header = Buffer.alloc(9);
  MAGIC.copy(header, 0);
  header[4] = flags;
  header[5] = s.length;
  header[6] = i.length;
  header.writeUInt16BE(t.length, 7);
  return Buffer.concat([header, s, i, t, data]);
}

function tryUnpackEnvelope(buf) {
  if (buf.length < 9 || !buf.subarray(0, 4).equals(MAGIC)) return null;
  const flags = buf[4], saltLen = buf[5], ivLen = buf[6], tagLen = buf.readUInt16BE(7);
  const total = 9 + saltLen + ivLen + tagLen;
  if (buf.length < total) throw new Error("封装密文不完整或已被截断");
  let off = 9;
  const salt = buf.subarray(off, off + saltLen); off += saltLen;
  const iv = buf.subarray(off, off + ivLen); off += ivLen;
  const tag = buf.subarray(off, off + tagLen); off += tagLen;
  return { salt, iv, tag, ciphertext: buf.subarray(off), flags };
}

function resolveSymmetricKey(params, variant, saltBuf) {
  const keyFormat = params.keyFormat || "utf8";
  const keyRaw = parseData(params.key || "", keyFormat);
  const deriveMode = params.keyDerive || "auto";
  if (!keyRaw.length) throw new Error("请输入密钥或口令");

  // RC4 使用可变长密钥，严格原样优先
  if (variant.family === "RC4") {
    if (deriveMode === "sha256") return { key: crypto.createHash("sha256").update(keyRaw).digest(), usedSalt: null };
    if (deriveMode === "pbkdf2" || (deriveMode === "auto" && (keyRaw.length < 5 || keyRaw.length > 64))) {
      const s = saltBuf || crypto.randomBytes(16);
      return { key: deriveKey(keyRaw, s, variant.keyBytes), usedSalt: s };
    }
    return { key: keyRaw, usedSalt: null };
  }

  const need = variant.keyBytes;
  if (deriveMode === "raw" || keyFormat === "hex" && deriveMode === "auto" && keyRaw.length === need) {
    if (keyRaw.length !== need) throw new Error(`密钥长度不匹配：${variant.label} 需要 ${need} 字节（${need * 8} 位），当前为 ${keyRaw.length} 字节。可调整密钥长度或改用「自动派生 / PBKDF2」`);
    return { key: keyRaw, usedSalt: null };
  }
  if (deriveMode === "auto" && keyRaw.length === need) return { key: keyRaw, usedSalt: null };
  if (deriveMode === "sha256") return { key: crypto.createHash("sha256").update(keyRaw).digest().subarray(0, need), usedSalt: null };
  // auto（长度不符）或 pbkdf2 -> PBKDF2 派生
  const s = saltBuf && saltBuf.length ? saltBuf : crypto.randomBytes(16);
  return { key: deriveKey(keyRaw, s, need), usedSalt: s };
}

function resolveIv(params, variant, packedIv) {
  const ivNeed = variant.ivBytes;
  if (!ivNeed) return Buffer.alloc(0);
  if (packedIv) return packedIv;
  let iv = parseData(params.iv || "", params.ivFormat || "utf8");
  if (variant.family === "DES" && iv.length !== 8) throw new Error(`DES IV 必须为 8 字节，当前 ${iv.length} 字节`);
  if (variant.family === "CHACHA20" && variant.mode === "stream") {
    if (iv.length === 12) {
      // 12 字节 nonce 补 4 字节小端计数器 0 前缀/后缀：OpenSSL chacha20 IV 布局为 4 字节 counter(LE) + 12 字节 nonce
      iv = Buffer.concat([Buffer.alloc(4), iv]);
    }
  }
  if (iv.length !== ivNeed) {
    throw new Error(`IV / Nonce 长度不匹配：当前模式需要 ${ivNeed} 字节，当前为 ${iv.length} 字节（hex 输入注意每 2 字符为 1 字节）。留空并勾选封装模式可自动生成。`);
  }
  return iv;
}

function doSymmetric(params) {
  const variant = findVariant(params.variant || "aes-128-cbc");
  const action = params.action === "decrypt" ? "decrypt" : "encrypt";
  const inFormat = params.inputFormat || "utf8";
  const outFormat = params.outputFormat || (variant.aead || variant.family === "DES" || variant.family === "RC4" ? "base64" : "base64");
  const nopad = params.padding === "none";
  const aad = params.aad ? parseData(params.aad, params.aadFormat || "utf8") : Buffer.alloc(0);
  const pack = params.pack !== false; // 默认自包含封装

  let data = parseData(params.input ?? "", inFormat);
  let saltBuf = null;
  let envIv = null, envTag = null;

  if (action === "decrypt" && pack) {
    const env = tryUnpackEnvelope(data);
    if (env) {
      data = env.ciphertext;
      if (env.salt.length) saltBuf = env.salt;
      envIv = env.iv;
      envTag = env.tag;
    }
  }

  if (action === "encrypt") {
    if (!saltBuf) saltBuf = params.salt ? parseData(params.salt, params.saltFormat || "utf8") : null;
    const { key, usedSalt } = resolveSymmetricKey(params, variant, saltBuf);
    saltBuf = usedSalt;
    const needIv = variant.ivBytes;
    let iv = parseData(params.iv || "", params.ivFormat || "utf8");
    if (variant.family === "CHACHA20" && variant.mode === "stream" && iv.length === 12) iv = Buffer.concat([Buffer.alloc(4), iv]);
    if (!iv.length && needIv) iv = crypto.randomBytes(needIv);
    if (needIv && iv.length !== needIv) {
      throw new Error(`IV 长度不正确：需要 ${needIv} 字节（当前 ${iv.length} 字节）。可留空由工具自动生成。`);
    }

    const resultBuf = encryptRaw(data, key, iv, variant, { nopad, aad, tagLength: params.tagLength });
    const tag = resultBuf.tag || null;
    const payload = resultBuf.data;
    const packed = packEnvelope({ salt: saltBuf, iv: needIv ? iv : null, tag, data: payload });
    return {
      ok: true,
      action: "encrypt",
      variant: variant.label,
      result: formatData(pack ? packed : payload, outFormat),
      packedResult: formatData(packed, "base64"),
      rawCiphertextHex: payload.toString("hex"),
      ivHex: iv.length ? iv.toString("hex") : "",
      saltHex: saltBuf ? saltBuf.toString("hex") : "",
      tagHex: tag ? tag.toString("hex") : "",
      keyHex: key.toString("hex"),
      derivedKey: saltBuf ? true : false,
      bytesIn: data.length,
      bytesOut: payload.length,
      envelope: pack ? "CTB1 封装（已内嵌 IV/盐/认证标签，解密直接粘贴即可）" : "原始密文（需手动填写 IV / Tag）",
    };
  }

  // decrypt
  const { key } = resolveSymmetricKey(params, variant, saltBuf || (params.salt ? parseData(params.salt, params.saltFormat || "utf8") : null));
  const iv = resolveIv(params, variant, envIv);
  const tagHexOrB64 = params.tag || "";
  let tagBuf = envTag;
  if (!tagBuf && tagHexOrB64) {
    tagBuf = parseData(tagHexOrB64, params.tagFormat || (params.tagFormat === "base64" ? "base64" : "hex"));
  }
  let plain;
  try {
    plain = decryptRaw(data, key, iv, variant, { nopad, aad, tag: tagBuf, tagLength: params.tagLength });
  } catch (err) {
    if (variant.aead) throw new Error("解密失败：认证标签校验未通过。请检查密钥、IV、AAD（附加数据）或密文是否完整正确。" + (err.message ? `（${err.message}）` : ""));
    throw new Error("解密失败：数据格式、填充或密钥/IV 不正确。" + (err.message ? `（${err.message}）` : ""));
  }
  let resultText = formatData(plain, outFormat);
  let looksBinary = outFormat === "utf8" && plain.includes(0);
  return {
    ok: true,
    action: "decrypt",
    variant: variant.label,
    result: resultText,
    hex: plain.toString("hex"),
    base64: plain.toString("base64"),
    bytesIn: data.length,
    bytesOut: plain.length,
    binaryWarning: looksBinary ? "解密结果包含 NUL/不可见字节，若原文不是纯文本可切换 Hex / Base64 查看。" : undefined,
  };
}

function encryptRaw(data, key, iv, variant, opts) {
  if (variant.engine === "js-des") {
    if (opts.aad.length) throw new Error("DES 不支持 AAD 附加认证数据");
    return { data: desCrypt(data, key, variant.mode, iv, false, opts.nopad), tag: null };
  }
  if (variant.engine === "js-rc4") {
    if (opts.aad.length) throw new Error("RC4 不支持 AAD");
    return { data: rc4Crypt(data, key, Number(opts.drop) || 0), tag: null };
  }
  const cipherName = variant.nodeCipher;
  if (variant.mode === "stream") {
    const c = crypto.createCipheriv(cipherName, key, iv);
    c.setAutoPadding(false);
    return { data: Buffer.concat([c.update(data), c.final()]), tag: null };
  }
  if (variant.aead) {
    const c = crypto.createCipheriv(cipherName, key, iv, { authTagLength: opts.tagLength || variant.aeadTagBytes });
    if (variant.mode === "ccm") c.setAAD(aadOrEmpty(opts.aad), { plaintextLength: data.length });
    else if (opts.aad && opts.aad.length) c.setAAD(opts.aad);
    c.setAutoPadding(!opts.nopad);
    const enc = Buffer.concat([c.update(data), c.final()]);
    return { data: enc, tag: c.getAuthTag() };
  }
  const c = crypto.createCipheriv(cipherName, key, iv);
  c.setAutoPadding(!opts.nopad);
  return { data: Buffer.concat([c.update(data), c.final()]), tag: null };
}

function aadOrEmpty(aad) { return aad && aad.length ? aad : Buffer.alloc(0); }

function decryptRaw(data, key, iv, variant, opts) {
  if (variant.engine === "js-des") return desCrypt(data, key, variant.mode, iv, true, opts.nopad);
  if (variant.engine === "js-rc4") return rc4Crypt(data, key, Number(opts.drop) || 0);
  const cipherName = variant.nodeCipher;
  if (variant.mode === "stream") {
    const d = crypto.createDecipheriv(cipherName, key, iv);
    d.setAutoPadding(false);
    return Buffer.concat([d.update(data), d.final()]);
  }
  if (variant.aead) {
    if (!opts.tag || !opts.tag.length) throw new Error("缺少认证标签 AuthTag（非封装模式请填写 Tag 字段）");
    const d = crypto.createDecipheriv(cipherName, key, iv, { authTagLength: opts.tagLength || opts.tag.length });
    if (variant.mode === "ccm") d.setAAD(aadOrEmpty(opts.aad), { plaintextLength: data.length });
    else if (opts.aad && opts.aad.length) d.setAAD(opts.aad);
    d.setAuthTag(opts.tag);
    d.setAutoPadding(!opts.nopad);
    return Buffer.concat([d.update(data), d.final()]);
  }
  const d = crypto.createDecipheriv(cipherName, key, iv);
  d.setAutoPadding(!opts.nopad);
  return Buffer.concat([d.update(data), d.final()]);
}

function generateSecret(params) {
  const kind = params.kind || "key";
  if (kind === "iv") {
    const bytes = Math.min(Math.max(Number(params.bytes) || 16, 1), 1024);
    const buf = crypto.randomBytes(bytes);
    return { hex: buf.toString("hex"), base64: buf.toString("base64"), utf8Safe: buf.toString("hex") };
  }
  const bytes = Math.min(Math.max(Number(params.bytes) || 32, 1), 1024);
  const buf = crypto.randomBytes(bytes);
  return { hex: buf.toString("hex"), base64: buf.toString("base64") };
}

function doPbkdf2(params) {
  const password = parseData(params.password || "", params.passwordFormat || "utf8");
  const salt = parseData(params.salt || "salt", params.saltFormat || "utf8");
  const keyLen = Math.min(Math.max(Number(params.keyLength) || 32, 1), 1024);
  const iterations = Math.min(Math.max(Number(params.iterations) || 100000, 1), 5000000);
  const digest = resolveHashId(params.digest || "sha256");
  if (!AVAILABLE_HASHES.has(digest)) throw new Error("不支持的 PBKDF2 摘要算法：" + digest);
  const key = crypto.pbkdf2Sync(password, salt, iterations, keyLen, digest);
  return { result: formatData(key, params.outputFormat || "hex"), hex: key.toString("hex"), base64: key.toString("base64"), iterations, keyLength: keyLen };
}

// ---------------------------------------------------------------------------
// 非对称加密 / 签名验签 / 密钥生成（RSA、ECDSA、Ed25519）
// ---------------------------------------------------------------------------
function parseKeyObject(pem, isPrivate, passphrase) {
  const text = String(pem || "").trim();
  if (!text) throw new Error(isPrivate ? "请提供私钥（PEM 格式）" : "请提供公钥（PEM 格式）");
  try {
    if (isPrivate) {
      const opts = { key: text };
      if (passphrase) opts.passphrase = passphrase;
      return crypto.createPrivateKey(opts);
    }
    try { return crypto.createPublicKey(text); }
    catch {
      // 兼容仅含公钥参数的 PKCS#1 RSA PUBLIC KEY 文本
      return crypto.createPublicKey({ key: Buffer.from(text, "utf8"), format: "pem", type: "pkcs1" });
    }
  } catch (e) {
    throw new Error("密钥解析失败，请确认 PEM 内容完整（含 BEGIN/END 行）：" + e.message);
  }
}

function doRsa(params) {
  const action = params.action || "encrypt";
  const encFormat = params.inputFormat || "utf8";
  const outFormat = params.outputFormat || "base64";

  if (action === "encrypt" || action === "decrypt") {
    const input = parseData(params.input || "", action === "encrypt" ? encFormat : (params.cipherFormat || "base64"));
    const padName = params.padding || "oaep";
    const oaepHash = resolveHashId(params.oaepHash || "sha256");
    let padding;
    if (padName === "pkcs1") padding = crypto.constants.RSA_PKCS1_PADDING;
    else if (padName === "no_padding") padding = crypto.constants.RSA_NO_PADDING;
    else padding = crypto.constants.RSA_PKCS1_OAEP_PADDING;
    const common = { padding };
    if (padding === crypto.constants.RSA_PKCS1_OAEP_PADDING) {
      common.oaepHash = oaepHash;
      if (params.oaepLabel) common.oaepLabel = parseData(params.oaepLabel, "utf8");
    }
    let out;
    try {
      if (action === "encrypt") {
        const key = parseKeyObject(params.publicKey, false);
        if (key.asymmetricKeyType !== "rsa") throw new Error("加密仅支持 RSA 密钥");
        out = crypto.publicEncrypt({ ...common, key }, input);
      } else {
        const key = parseKeyObject(params.privateKey, true, params.passphrase);
        if (key.asymmetricKeyType !== "rsa") throw new Error("解密仅支持 RSA 密钥");
        out = crypto.privateDecrypt({ ...common, key }, input);
      }
    } catch (err) {
      throw new Error((action === "encrypt" ? "RSA 加密失败：" : "RSA 解密失败：") + err.message + "（常见原因：明文超过密钥长度限制、OAEP 哈希参数不一致或密文被修改）");
    }
    return { result: formatData(out, outFormat), hex: out.toString("hex"), bytesIn: input.length, bytesOut: out.length, action, algorithm: "RSA" };
  }

  if (action === "sign" || action === "verify") {
    const msg = parseData(params.input || "", params.inputFormat || "utf8");
    const digest = resolveHashId(params.hash || "sha256");
    const pss = params.rsaPadding === "pss";
    let sig;
    try {
      if (action === "sign") {
        const key = parseKeyObject(params.privateKey, true, params.passphrase);
        const opts = { key };
        if (key.asymmetricKeyType === "rsa" && pss) { opts.padding = crypto.constants.RSA_PSS_PADDING; opts.saltLength = crypto.constants.RSA_PSS_SALTLEN_DIGEST; }
        sig = crypto.sign(key.asymmetricKeyType === "ed25519" ? null : digest, msg, opts);
        return { result: formatData(sig, outFormat), hex: sig.toString("hex"), bytesOut: sig.length, action, algorithm: key.asymmetricKeyType };
      }
      const key = parseKeyObject(params.publicKey, false);
      const opts = { key };
      if (key.asymmetricKeyType === "rsa" && pss) { opts.padding = crypto.constants.RSA_PSS_PADDING; opts.saltLength = crypto.constants.RSA_PSS_SALTLEN_DIGEST; }
      const sigInput = String(params.signature || "").trim();
      const sigBuf = params.signatureFormat === "hex"
        ? parseData(sigInput, "hex")
        : (sigInput && !/^[A-Za-z0-9+/]+={0,2}$/.test(sigInput.replace(/\s+/g, "")) && params.signatureFormat !== "base64"
          ? parseData(sigInput, "hex")
          : parseData(sigInput || "0=", params.signatureFormat || "base64"));
      const valid = crypto.verify(key.asymmetricKeyType === "ed25519" ? null : digest, msg, opts, sigBuf);
      return { valid, action, algorithm: key.asymmetricKeyType };
    } catch (err) {
      throw new Error((action === "sign" ? "签名失败：" : "验签失败：") + err.message);
    }
  }

  throw new Error("不支持的 RSA 操作：" + action);
}

function generateKeyPair(params) {
  const type = params.type || "rsa";
  const passphrase = params.passphrase || "";
  let publicKey, privateKey;
  if (type === "rsa") {
    const bits = [1024, 2048, 3072, 4096].includes(Number(params.modulusLength)) ? Number(params.modulusLength) : 2048;
    ({ publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: bits,
      publicExponent: 0x10001,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: passphrase ? { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } : { type: "pkcs8", format: "pem" },
    }));
  } else if (type === "ec") {
    const curve = ["prime256v1", "secp384r1", "secp521r1", "secp256k1"].includes(params.curve) ? params.curve : "prime256v1";
    ({ publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
      namedCurve: curve,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: passphrase ? { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } : { type: "pkcs8", format: "pem" },
    }));
  } else if (type === "ed25519") {
    ({ publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: passphrase ? { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase } : { type: "pkcs8", format: "pem" },
    }));
  } else {
    throw new Error("不支持的密钥类型：" + type);
  }
  return { publicKey, privateKey, type };
}

// ---------------------------------------------------------------------------
// 编码解码 / 经典密码（Base64、Base32、Base58、Hex、URL、Unicode、摩斯、凯撒等）
// ---------------------------------------------------------------------------
const MORSE_MAP = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---", K: "-.-", L: ".-..", M: "--",
  N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-", "5": ".....", "6": "-....", "7": "--...", "8": "---..", "9": "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "!": "-.-.--", "'": ".----.", "/": "-..-.", "(": "-.--.", ")": "-.--.-", ":": "---...", ";": "-.-.-.", "=": "-...-", "+": ".-.-.", "-": "-....-", "_": "..--.-", '"': ".-..-.", "@": ".--.-.", "&": ".-...", " ": "/",
};
const MORSE_REV = Object.fromEntries(Object.entries(MORSE_MAP).filter(([k]) => k !== " ").map(([k, v]) => [v, k]));

function caesarShift(text, shift) {
  const s = ((Number(shift) || 0) % 26 + 26) % 26;
  return text.replace(/[A-Za-z]/g, (ch) => {
    const base = ch.charCodeAt(0) < 97 ? 65 : 97;
    return String.fromCharCode(base + (ch.charCodeAt(0) - base + s) % 26);
  });
}

function vigenere(text, key, decrypt) {
  const k = String(key || "").replace(/[^A-Za-z]/g, "").toUpperCase();
  if (!k) throw new Error("维吉尼亚密码需要一个英文字母密钥");
  let idx = 0;
  return text.replace(/[A-Za-z]/g, (ch) => {
    const base = ch.charCodeAt(0) < 97 ? 65 : 97;
    const shift = k.charCodeAt(idx++ % k.length) - 65;
    const offset = decrypt ? (ch.charCodeAt(0) - base - shift + 26) % 26 : (ch.charCodeAt(0) - base + shift) % 26;
    return String.fromCharCode(base + offset);
  });
}

function railFence(text, rails, decrypt) {
  const n = Math.max(2, Math.min(Number(rails) || 3, 32));
  if (n < 2) return text;
  if (!decrypt) {
    const rows = Array.from({ length: n }, () => "");
    let r = 0, dir = 1;
    for (const ch of text) {
      rows[r] += ch;
      if (r === 0) dir = 1; else if (r === n - 1) dir = -1;
      r += dir;
    }
    return rows.join("");
  }
  const len = text.length;
  const pattern = [];
  let r = 0, dir = 1;
  for (let i = 0; i < len; i++) {
    pattern.push(r);
    if (r === 0) dir = 1; else if (r === n - 1) dir = -1;
    r += dir;
  }
  const counts = new Array(n).fill(0);
  for (const rr of pattern) counts[rr]++;
  const rows = [];
  let pos = 0;
  for (let i = 0; i < n; i++) { rows.push(text.slice(pos, pos + counts[i]).split("")); pos += counts[i]; }
  const out = [];
  const cursor = new Array(n).fill(0);
  for (const rr of pattern) out.push(rows[rr][cursor[rr]++]);
  return out.join("");
}

function doCodec(params) {
  const codec = params.codec || "base64";
  const action = params.action === "decode" ? "decode" : "encode";
  const input = String(params.input ?? "");
  const outFormat = params.outputFormat || "text";

  const decodeBufInput = (text, fmt) => {
    if (!fmt || fmt === "utf8" || fmt === "text") return Buffer.from(text, "utf8");
    return parseData(text, fmt);
  };

  switch (codec) {
    case "base64": {
      if (action === "encode") return { result: decodeBufInput(input, params.inputFormat).toString("base64") };
      return { result: formatData(parseData(input, "base64"), outFormat) };
    }
    case "base64url": {
      if (action === "encode") return { result: decodeBufInput(input, params.inputFormat).toString("base64url") };
      return { result: formatData(parseData(input, "base64url"), outFormat) };
    }
    case "base32": {
      if (action === "encode") return { result: base32Encode(decodeBufInput(input, params.inputFormat)) };
      return { result: formatData(base32Decode(input), outFormat) };
    }
    case "base58": {
      if (action === "encode") return { result: base58Encode(decodeBufInput(input, params.inputFormat)) };
      return { result: formatData(base58Decode(input), outFormat) };
    }
    case "hex": {
      if (action === "encode") {
        const buf = decodeBufInput(input, params.inputFormat);
        return { result: params.uppercase ? buf.toString("hex").toUpperCase() : buf.toString("hex") };
      }
      return { result: formatData(parseData(input, "hex"), outFormat) };
    }
    case "url": {
      if (action === "encode") return { result: params.encodeAll ? encodeURIComponent(input).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()) : encodeURIComponent(input) };
      try { return { result: decodeURIComponent(input.replace(/\+/g, " ")) }; }
      catch { throw new Error("URL 解码失败：包含不完整的 % 转义序列"); }
    }
    case "unicode": {
      if (action === "encode") {
        return { result: Array.from(input).map((ch) => {
          const cp = ch.codePointAt(0);
          return cp > 0xffff ? "\\u{" + cp.toString(16) + "}" : "\\u" + cp.toString(16).padStart(4, "0");
        }).join("") };
      }
      const out = input.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|U\+([0-9a-fA-F]{4,6})/gi, (_, a, b, c) => String.fromCodePoint(parseInt(a || b || c, 16)));
      return { result: out };
    }
    case "html": {
      if (action === "encode") {
        return { result: input.replace(/[&<>"'`]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[ch])) };
      }
      return { result: input.replace(/&#x([0-9a-f]+);?|&#(\d+);?|&(amp|lt|gt|quot|apos|nbsp);/gi, (_, hex, dec, name) => {
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (dec) return String.fromCodePoint(Number(dec));
        return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[name.toLowerCase()] || "");
      }) };
    }
    case "morse": {
      if (action === "encode") return { result: Array.from(input.toUpperCase()).map((ch) => MORSE_MAP[ch] ?? "").join(" ").replace(/\s*\/\s*/g, " / ").trim() };
      return { result: input.trim().split(/\s*\/\s+|\s{3,}/).map((word) => word.split(/\s+/).map((code) => MORSE_REV[code] || "").join("")).join(" ") };
    }
    case "caesar": {
      const shift = Number(params.shift) || 3;
      return { result: caesarShift(input, action === "encode" ? shift : -shift) };
    }
    case "rot13":
      return { result: caesarShift(input, 13) };
    case "atbash":
      return { result: input.replace(/[A-Za-z]/g, (ch) => {
        const base = ch.charCodeAt(0) < 97 ? 65 : 97;
        return String.fromCharCode(base + 25 - (ch.charCodeAt(0) - base));
      }) };
    case "vigenere":
      return { result: vigenere(input, params.key, action === "decode") };
    case "railfence":
      return { result: railFence(input, params.rails || 3, action === "decode") };
    case "ascii-codes": {
      if (action === "encode") {
        const buf = Buffer.from(input, "utf8");
        const sep = params.separator ?? " ";
        return { result: Array.from(buf).map((b) => params.hex ? "0x" + b.toString(16).padStart(2, "0") : String(b)).join(sep) };
      }
      const nums = input.trim().split(/[\s,;，、]+/).filter(Boolean).map((token) => token.toLowerCase().startsWith("0x") ? parseInt(token, 16) : (token.includes("\\x") ? parseInt(token.replace(/\\x/gi, ""), 16) : Number(token)));
      if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 0x10ffff)) throw new Error("包含无效的字符编码数值");
      if (params.codeUnit === "char") return { result: nums.map((n) => String.fromCodePoint(n)).join("") };
      return { result: Buffer.from(nums.map((n) => n & 0xff)).toString("utf8") };
    }
    default:
      throw new Error("不支持的编解码类型：" + codec);
  }
}

module.exports = {
  parseData, formatData, catalogHashGroups, doHash, doMultiHash,
  catalogSymmetric, doSymmetric, generateSecret, doPbkdf2,
  doRsa, generateKeyPair, doCodec, base32Encode, base32Decode, base58Encode, base58Decode,
};
