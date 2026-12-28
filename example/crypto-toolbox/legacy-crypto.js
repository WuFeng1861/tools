"use strict";

// 纯 JS 实现的 DES / 3DES / RC4，用于 OpenSSL 3 默认不再提供单 DES 与 RC4 的运行环境。
// 仅用于兼容旧系统或教学对比；新场景请使用 AES-GCM / ChaCha20-Poly1305。

const S_BOX = [
  [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
];

const IP_TABLE = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
const FP_TABLE = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
const E_TABLE = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
const P_TABLE = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];

function permute(value, bits, table) {
  let out = 0n;
  for (const pos of table) {
    out = (out << 1n) | ((value >> BigInt(bits - pos)) & 1n);
  }
  return out;
}

function rotl28(v, s) {
  return ((v << s) | (v >>> (28 - s))) & 0x0fffffff;
}

function keySchedule(key8) {
  const k = BigInt("0x" + Buffer.from(key8).toString("hex"));
  const perm = permute(k, 64, PC1);
  let c = Number((perm >> 28n) & 0x0fffffffn);
  let d = Number(perm & 0x0fffffffn);
  const keys = [];
  for (let i = 0; i < 16; i++) {
    c = rotl28(c, SHIFTS[i]);
    d = rotl28(d, SHIFTS[i]);
    const combined = (BigInt(c) << 28n) | BigInt(d);
    keys.push(permute(combined, 56, PC2));
  }
  return keys;
}

function desBlock(block8, subkeys, decrypt) {
  const input = BigInt("0x" + Buffer.from(block8).toString("hex"));
  const ip = permute(input, 64, IP_TABLE);
  let left = Number(ip >> 32n) >>> 0;
  let right = Number(ip & 0xffffffffn) >>> 0;
  for (let i = 0; i < 16; i++) {
    const key = subkeys[decrypt ? 15 - i : i];
    const expanded = permute(BigInt(right), 32, E_TABLE) ^ key;
    let sOut = 0;
    for (let s = 0; s < 8; s++) {
      const six = Number((expanded >> BigInt(42 - s * 6)) & 0x3fn);
      const row = ((six & 0x20) >> 4) | (six & 1);
      const col = (six >> 1) & 0xf;
      sOut = (sOut << 4) | S_BOX[s][row * 16 + col];
    }
    const f = Number(permute(BigInt(sOut), 32, P_TABLE));
    const next = (left ^ f) >>> 0;
    left = right;
    right = next;
  }
  const preOut = (BigInt(right) << 32n) | BigInt(left);
  const out = permute(preOut, 64, FP_TABLE);
  const hex = out.toString(16).padStart(16, "0");
  return Buffer.from(hex, "hex");
}

function pkcs7Pad(buf, blockSize) {
  const padLen = blockSize - (buf.length % blockSize);
  return Buffer.concat([buf, Buffer.alloc(padLen, padLen)]);
}

function pkcs7Unpad(buf, blockSize) {
  if (!buf.length || buf.length % blockSize !== 0) throw new Error("密文长度不是分组大小的整数倍（数据损坏或密钥/模式不正确）");
  const pad = buf[buf.length - 1];
  if (pad < 1 || pad > blockSize) throw new Error("填充校验失败（密钥、IV 或模式可能不正确）");
  for (let i = buf.length - pad; i < buf.length; i++) {
    if (buf[i] !== pad) throw new Error("填充校验失败（密钥、IV 或模式可能不正确）");
  }
  return buf.subarray(0, buf.length - pad);
}

function xorBlock(a, b) {
  const out = Buffer.allocUnsafe(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
}

function incrementIv(iv) {
  const next = Buffer.from(iv);
  for (let i = next.length - 1; i >= 0; i--) {
    next[i] = (next[i] + 1) & 0xff;
    if (next[i] !== 0) break;
  }
  return next;
}

function desCrypt(data, key, mode = "cbc", iv, decrypt = false, nopad = false) {
  const blockSize = 8;
  if (key.length !== 8) throw new Error("DES 密钥必须为 8 字节");
  const subkeys = keySchedule(key);
  let input = data;
  if (!decrypt) {
    if (nopad && input.length % blockSize !== 0) throw new Error("关闭填充时，数据长度必须是 8 字节的整数倍");
    input = nopad ? Buffer.from(input) : pkcs7Pad(input, blockSize);
  } else if (input.length % blockSize !== 0) {
    throw new Error("密文长度不是 8 的整数倍");
  }

  const out = [];
  if (mode === "ecb") {
    for (let i = 0; i < input.length; i += blockSize) {
      out.push(desBlock(input.subarray(i, i + blockSize), subkeys, decrypt));
    }
  } else if (mode === "cbc") {
    let prev = Buffer.from(iv);
    for (let i = 0; i < input.length; i += blockSize) {
      const block = input.subarray(i, i + blockSize);
      if (!decrypt) {
        const enc = desBlock(xorBlock(block, prev), subkeys, false);
        out.push(enc);
        prev = enc;
      } else {
        out.push(xorBlock(desBlock(block, subkeys, true), prev));
        prev = block;
      }
    }
  } else if (mode === "cfb" || mode === "ofb") {
    let feedback = Buffer.from(iv);
    for (let i = 0; i < input.length; i += blockSize) {
      const stream = desBlock(feedback, subkeys, false);
      const block = input.subarray(i, i + blockSize);
      const res = xorBlock(block, stream.subarray(0, block.length));
      out.push(res);
      if (mode === "ofb") feedback = stream;
      else feedback = decrypt ? block : res;
    }
  } else if (mode === "ctr") {
    let counter = Buffer.from(iv);
    for (let i = 0; i < input.length; i += blockSize) {
      const stream = desBlock(counter, subkeys, false);
      const block = input.subarray(i, i + blockSize);
      out.push(xorBlock(block, stream.subarray(0, block.length)));
      counter = incrementIv(counter);
    }
  } else {
    throw new Error("不支持的 DES 模式：" + mode);
  }
  const result = Buffer.concat(out);
  return decrypt && !nopad ? pkcs7Unpad(result, blockSize) : result;
}

function rc4Crypt(data, key, drop = 0) {
  if (!key.length || key.length > 256) throw new Error("RC4 密钥长度需为 1~256 字节");
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i]; s[i] = s[j]; s[j] = tmp;
  }
  let i = 0; j = 0;
  for (let n = 0; n < drop; n++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i]; s[i] = s[j]; s[j] = tmp;
  }
  const out = Buffer.allocUnsafe(data.length);
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i]; s[i] = s[j]; s[j] = tmp;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

module.exports = { desCrypt, rc4Crypt };
