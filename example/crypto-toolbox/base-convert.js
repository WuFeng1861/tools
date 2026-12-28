"use strict";

// 任意精度进制换算（基于 BigInt + 分数位展开），支持 2~62 进制、自定义字符表、批量转换与位运算。

const DEFAULT_ALPHABETS = {
  standard: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  alnumLower: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
};

function parseIntegerBigInt(str, base, caseSensitive) {
  const alphabet = base <= 36 && !caseSensitive
    ? null
    : DEFAULT_ALPHABETS.standard.slice(0, base);
  const map = new Map();
  const chars = alphabet || DEFAULT_ALPHABETS.standard.slice(0, base);
  for (let i = 0; i < base; i++) {
    map.set(chars[i], BigInt(i));
    if (!caseSensitive && i < 36) {
      map.set(chars[i].toUpperCase(), BigInt(i));
      map.set(chars[i].toLowerCase(), BigInt(i));
    }
  }
  let n = 0n;
  for (const ch of str) {
    const d = map.get(ch);
    if (d === undefined || d >= BigInt(base)) throw new Error(`字符 "${ch}" 不是合法的 ${base} 进制数字`);
    n = n * BigInt(base) + d;
  }
  return n;
}

function bigintToBase(n, base) {
  const chars = DEFAULT_ALPHABETS.standard;
  if (n === 0n) return "0";
  const b = BigInt(base);
  let out = "";
  while (n > 0n) {
    out = chars[Number(n % b)] + out;
    n /= b;
  }
  return out;
}

function convertInteger(inputStr, fromBase, toBase) {
  const clean = inputStr.trim();
  if (!clean) return "";
  const n = parseIntegerBigInt(clean, fromBase, false);
  return bigintToBase(n, toBase);
}

function convertRadix(params) {
  const fromBase = Number(params.fromBase || 10);
  const toBase = Number(params.toBase || 16);
  if (!Number.isInteger(fromBase) || fromBase < 2 || fromBase > 62) throw new Error("源进制必须在 2 ~ 62 之间");
  if (!Number.isInteger(toBase) || toBase < 2 || toBase > 62) throw new Error("目标进制必须在 2 ~ 62 之间");

  let raw = String(params.value ?? "").trim();
  if (!raw) throw new Error("请输入要转换的数值");
  raw = raw.replace(/[\s_]/g, "").replace(/,/g, "");

  // 前缀识别
  if (/^[+-]?0x/i.test(raw)) raw = raw.replace(/0x/i, "");
  else if (/^[+-]?0b/i.test(raw)) raw = raw.replace(/0b/i, "");
  else if (/^[+-]?0o/i.test(raw)) raw = raw.replace(/0o/i, "");

  let negative = false;
  if (raw.startsWith("-")) { negative = true; raw = raw.slice(1); }
  else if (raw.startsWith("+")) raw = raw.slice(1);
  if (!raw) throw new Error("数值不能为空");

  const parts = raw.split(/[.．]/);
  if (parts.length > 2) throw new Error("数值中只能包含一个小数点");
  const intPart = parts[0] || "0";
  const fracPart = parts[1] || "";

  const intVal = parseIntegerBigInt(intPart, fromBase, false);
  let intOut = bigintToBase(intVal, toBase);

  // 小数部分：十进制精确分数转换，避免浮点精度丢失
  let fracOut = "";
  if (fracPart) {
    const fracDigits = parseIntegerBigInt(fracPart, fromBase, false);
    const denom = BigInt(fromBase) ** BigInt(fracPart.length);
    let rem = fracDigits;
    const toB = BigInt(toBase);
    const maxFrac = Math.min(Math.max(Number(params.fractionDigits) || 16, 1), 200);
    const seen = new Map();
    let nonZero = fracDigits > 0n;
    for (let i = 0; i < maxFrac; i++) {
      rem *= toB;
      const digit = Number(rem / denom);
      rem %= denom;
      fracOut += DEFAULT_ALPHABETS.standard[digit];
      if (rem === 0n) break;
    }
    if (!nonZero) fracOut = "0";
  }

  const sign = negative && (intVal !== 0n || fracOut.replace(/0/g, "") !== "") ? "-" : "";
  const result = sign + intOut + (fracOut ? "." + fracOut : "");

  const prefixes = {
    "2": "0b" + result.replace(/^-/, ""),
    "8": "0o" + result.replace(/^-/, ""),
    "16": "0x" + result.toUpperCase().replace(/^-/, ""),
  };
  const bitLen = intVal > 0n ? intVal.toString(2).length : 0;
  return {
    result,
    fromBase, toBase,
    prefixes,
    bitLength: bitLen,
    byteLength: Math.ceil(bitLen / 8),
    approximate: !!(fracPart && fracOut && parseInt(fracOut, 36) !== 0),
  };
}

function convertAllBases(value) {
  const bases = [2, 4, 8, 10, 16, 32, 36, 58, 62];
  const labels = { 2: "二进制 BIN", 4: "四进制", 8: "八进制 OCT", 10: "十进制 DEC", 16: "十六进制 HEX", 32: "三十二进制", 36: "三十六进制", 58: "Base58", 62: "六十二进制" };
  const rows = [];
  for (const b of bases) {
    try {
      const r = convertRadix({ value, fromBase: 10, toBase: b });
      rows.push({ base: b, label: labels[b], result: r.result });
    } catch (e) {
      rows.push({ base: b, label: labels[b], error: e.message });
    }
  }
  return rows;
}

function autoConvert(params) {
  const text = String(params.value ?? "").trim();
  if (!text) throw new Error("请输入数值（可带 0x / 0b / 0o 前缀）");
  const m = text.match(/^(0x|0X|0b|0B|0o|0O)([0-9a-fA-F_]+)$/);
  let fromBase = Number(params.fromBase) || 0;
  let clean = text;
  if (m) {
    fromBase = { "0x": 16, "0b": 2, "0o": 8 }[m[1].toLowerCase()];
    clean = m[2];
  }
  if (!fromBase) {
    // 智能猜测：含 8/9 非八进制；含 a-f 视为十六进制；全 0/1 且较长视为二进制
    if (/^[01_]+$/.test(clean) && clean.replace(/_/g, "").length >= 4) fromBase = 2;
    else if (/[a-fA-F]/.test(clean)) fromBase = 16;
    else fromBase = 10;
  }
  const intVal = parseIntegerBigInt(clean.replace(/_/g, ""), fromBase, false);
  return {
    detectedBase: fromBase,
    hex: "0x" + bigintToBase(intVal, 16).toUpperCase(),
    dec: bigintToBase(intVal, 10),
    oct: "0o" + bigintToBase(intVal, 8),
    bin: "0b" + bigintToBase(intVal, 2),
    base36: bigintToBase(intVal, 36),
    bases: convertAllBases(clean).map((r) => ({ ...r, result: convertRadix({ value: clean, fromBase, toBase: r.base }).result })),
  };
}

function bitOperation(params) {
  const parseVal = (v) => {
    const s = String(v ?? "").trim().replace(/[\s_]/g, "");
    if (!s) return 0n;
    if (/^0x/i.test(s)) return BigInt(s);
    if (/^0b/i.test(s)) return BigInt(s);
    if (/^0o/i.test(s)) return BigInt(s);
    if (params.hexInput) return BigInt("0x" + s.replace(/-/g, ""));
    return BigInt(s);
  };
  const a = parseVal(params.a);
  const b = params.b !== undefined && params.b !== "" ? parseVal(params.b) : 0n;
  const bits = Number(params.bits) || 32;
  const mask = (1n << BigInt(bits)) - 1n;
  let out = 0n;
  switch (params.op || "and") {
    case "and": out = a & b; break;
    case "or": out = a | b; break;
    case "xor": out = a ^ b; break;
    case "not": out = (~a) & mask; break;
    case "shl": out = a << BigInt(Math.min(Math.max(Number(params.b) || 0, 0), 4096)); break;
    case "shr": out = a >> BigInt(Math.min(Math.max(Number(params.b) || 0, 0), 4096)); break;
    case "rol": {
      const n = BigInt(Number(params.b || 0)) % BigInt(bits);
      out = ((a << n) | (a >> (BigInt(bits) - n))) & mask;
      break;
    }
    case "ror": {
      const n = BigInt(Number(params.b || 0)) % BigInt(bits);
      out = ((a >> n) | (a << (BigInt(bits) - n))) & mask;
      break;
    }
    default: throw new Error("不支持的位运算：" + params.op);
  }
  out = BigInt.asUintN(bits, out);
  return {
    dec: out.toString(10),
    hex: "0x" + out.toString(16).toUpperCase().padStart(Math.ceil(bits / 4), "0"),
    oct: "0o" + out.toString(8),
    bin: "0b" + out.toString(2).padStart(bits, "0"),
    binaryGrouped: (out.toString(2).padStart(bits, "0").match(/.{1,4}/g) || []).join(" "),
  };
}

function asciiBaseConvert(params) {
  const text = String(params.text ?? "");
  if (!text) return { dec: "", hex: "", oct: "", bin: "", utf16: "" };
  const buf = Buffer.from(text, "utf8");
  const arr = Array.from(buf);
  return {
    dec: arr.join(" "),
    hex: arr.map((b) => b.toString(16).padStart(2, "0")).join(" "),
    hex0x: arr.map((b) => "0x" + b.toString(16).padStart(2, "0")).join(" "),
    oct: arr.map((b) => b.toString(8).padStart(3, "0")).join(" "),
    bin: arr.map((b) => b.toString(2).padStart(8, "0")).join(" "),
    utf16: Array.from(text).map((ch) => ch.codePointAt(0).toString(16).padStart(4, "0")).join(" "),
  };
}

function ieee754(params) {
  const val = Number(params.value);
  if (!Number.isFinite(val)) throw new Error("请输入有效的十进制浮点数");
  const precision = Number(params.precision) === 32 ? 32 : 64;
  const buf = Buffer.alloc(precision / 8);
  if (precision === 32) buf.writeFloatBE(val); else buf.writeDoubleBE(val);
  const u = precision === 32 ? BigInt(buf.readUInt32BE(0)) : buf.readBigUInt64BE(0);
  const signBits = precision === 32 ? 1 : 1;
  const expBits = precision === 32 ? 8 : 11;
  const mantBits = precision - signBits - expBits;
  const binStr = u.toString(2).padStart(precision, "0");
  const sign = binStr.slice(0, signBits);
  const exp = binStr.slice(signBits, signBits + expBits);
  const mant = binStr.slice(signBits + expBits);
  return {
    precision,
    hex: "0x" + buf.toString("hex").toUpperCase(),
    hexLE: "0x" + Buffer.from(buf).reverse().toString("hex").toUpperCase(),
    binary: binStr,
    grouped: [sign, exp, mant].join("  "),
    sign, exponent: exp, mantissa: mant,
    biasedExponent: precision === 32 ? buf.readUInt32BE(0) >>> 23 : Number(u >> 52n),
  };
}

module.exports = { convertRadix, convertAllBases, autoConvert, bitOperation, asciiBaseConvert, ieee754 };
