"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const core = require("../crypto-core");
const base = require("../base-convert");
const { desCrypt } = require("../legacy-crypto");
const { createServer } = require("../app");

test("MD5 / SHA256 / SHA512 / HMAC vectors", () => {
  assert.equal(core.doHash({ algorithm: "md5", data: "abc" }).result, "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(core.doHash({ algorithm: "sha256", data: "abc" }).result, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(core.doHash({ algorithm: "sha1", data: "abc" }).result, "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(core.doHash({ algorithm: "sm3", data: "abc" }).result, "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
  const hmac = core.doHash({ algorithm: "sha256", mode: "hmac", key: "key", data: "The quick brown fox jumps over the lazy dog" });
  assert.equal(hmac.result, "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  const multi = core.doMultiHash({ data: "abc" });
  assert.ok(multi.rows.length >= 10);
});

test("Base32 / Base58 roundtrip", () => {
  const buf = Buffer.from("Hello 世界! 12345", "utf8");
  assert.equal(core.base32Decode(core.base32Encode(buf)).toString("utf8"), buf.toString("utf8"));
  assert.equal(core.base58Decode(core.base58Encode(buf)).toString("utf8"), buf.toString("utf8"));
  assert.equal(core.base58Encode(Buffer.from([0, 0, 1])), "112");
  assert.deepEqual(core.base58Decode("112"), Buffer.from([0, 0, 1]));
});

test("DES known vectors & roundtrip in ECB/CBC/CFB/OFB/CTR", () => {
  const key = Buffer.from("133457799BBCDFF1", "hex");
  const pt = Buffer.from("0123456789ABCDEF", "hex");
  assert.equal(desCrypt(pt, key, "ecb", Buffer.alloc(0), false, true).toString("hex"), "85e813540f0ab405");
  for (const mode of ["ecb", "cbc", "cfb", "ofb", "ctr"]) {
    const out = core.doSymmetric({
      action: "encrypt", variant: `des-64-${mode}`, key: "12345678", iv: "87654321",
      input: "中文测试消息 abcdefghijklmno", pack: true,
    });
    assert.ok(out.ivHex || mode === "ecb");
    const dec = core.doSymmetric({
      action: "decrypt", variant: `des-64-${mode}`, key: "12345678", iv: "87654321",
      input: out.result, inputFormat: "base64", outputFormat: "utf8", pack: true,
    });
    assert.equal(dec.result, "中文测试消息 abcdefghijklmno", `DES ${mode}`);
  }
});

test("3DES / RC4 roundtrip", () => {
  for (const v of ["3des-192-cbc", "3des-192-ecb", "3des-128-cbc"]) {
    const e = core.doSymmetric({ action: "encrypt", variant: v, key: "passphrase-3des", input: "测试 3DES 消息", pack: true });
    const d = core.doSymmetric({ action: "decrypt", variant: v, key: "passphrase-3des", input: e.result, inputFormat: "base64", outputFormat: "utf8", pack: true });
    assert.equal(d.result, "测试 3DES 消息", v);
  }
  // OpenSSL 对比 3DES CBC
  const key = crypto.createHash("sha256").update("k").digest().subarray(0, 24);
  const iv = crypto.randomBytes(8);
  const nodeC = crypto.createCipheriv("des-ede3-cbc", key, iv);
  const expected = Buffer.concat([nodeC.update("cross-check", "utf8"), nodeC.final()]).toString("hex");
  const ours = core.doSymmetric({ action: "encrypt", variant: "3des-192-cbc", key: key.toString("hex"), keyFormat: "hex", keyDerive: "raw", iv: iv.toString("hex"), ivFormat: "hex", pack: false, outputFormat: "hex", input: "cross-check" });
  assert.equal(ours.result, expected);

  const rc4 = core.doSymmetric({ action: "encrypt", variant: "rc4-128-stream", key: "Key", keyDerive: "raw", pack: false, outputFormat: "hex", input: "Plaintext" });
  // 经典 RC4("Key", "Plaintext") = BBF316E8D940AF0AD3
  assert.equal(rc4.result, "bbf316e8d940af0ad3");
});

test("Symmetric catalog roundtrip across families and modes", () => {
  const families = core.catalogSymmetric();
  assert.ok(families.some((f) => f.family === "AES"));
  assert.ok(families.some((f) => f.family === "SM4"));
  const sample = families.flatMap((g) => g.variants);
  let tested = 0;
  for (const v of sample) {
    const keyBytes = v.family === "RC4" ? 16 : v.keyBytes;
    const keyHex = crypto.randomBytes(keyBytes).toString("hex");
    const ivHex = v.ivBytes ? crypto.randomBytes(v.ivBytes).toString("hex") : "";
    const plaintext = `Secret payload for ${v.id} 中文 ✓`;
    const e = core.doSymmetric({
      action: "encrypt", variant: v.id, key: keyHex, keyFormat: "hex", keyDerive: "raw",
      iv: ivHex, ivFormat: "hex", pack: true, input: plaintext,
    });
    const d = core.doSymmetric({
      action: "decrypt", variant: v.id, key: keyHex, keyFormat: "hex", keyDerive: "raw",
      iv: ivHex, ivFormat: "hex", pack: true, input: e.result, inputFormat: "base64", outputFormat: "utf8",
    });
    assert.equal(d.result, plaintext, `${v.id} failed`);
    tested++;
  }
  assert.ok(tested >= 50, `expected >=50 variants, got ${tested}`);
});

test("GCM / CCM AAD integrity and non-envelope mode", () => {
  const enc = core.doSymmetric({ action: "encrypt", variant: "aes-256-gcm", key: "k", input: "hello", aad: "header-1" });
  const dec = core.doSymmetric({ action: "decrypt", variant: "aes-256-gcm", key: "k", input: enc.result, inputFormat: "base64", aad: "header-1", outputFormat: "utf8" });
  assert.equal(dec.result, "hello");
  assert.throws(() => {
    core.doSymmetric({ action: "decrypt", variant: "aes-256-gcm", key: "wrong-key", input: enc.result, inputFormat: "base64", aad: "header-1" });
  }, /认证标签/);

  // 非封装模式手动传 IV + Tag
  const key256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const raw = core.doSymmetric({
    action: "encrypt", variant: "aes-256-gcm", key: key256, keyFormat: "hex", keyDerive: "raw",
    iv: "000102030405060708090a0b", ivFormat: "hex", pack: false, outputFormat: "hex", input: "manual-mode",
  });
  const rawDec = core.doSymmetric({
    action: "decrypt", variant: "aes-256-gcm", key: key256, keyFormat: "hex", keyDerive: "raw",
    iv: "000102030405060708090a0b", ivFormat: "hex", tag: raw.tagHex, pack: false, input: raw.result, inputFormat: "hex", outputFormat: "utf8",
  });
  assert.equal(rawDec.result, "manual-mode");
});

test("RSA encrypt/decrypt, sign/verify, EC & Ed25519", () => {
  const kp = core.generateKeyPair({ type: "rsa", modulusLength: 2048 });
  const enc = core.doRsa({ action: "encrypt", input: "机密消息 RSA", publicKey: kp.publicKey, padding: "oaep", oaepHash: "sha256" });
  const dec = core.doRsa({ action: "decrypt", input: enc.result, privateKey: kp.privateKey, padding: "oaep", oaepHash: "sha256", outputFormat: "utf8" });
  assert.equal(dec.result, "机密消息 RSA");

  const sig = core.doRsa({ action: "sign", input: "sign me", privateKey: kp.privateKey, hash: "sha256" });
  assert.equal(core.doRsa({ action: "verify", input: "sign me", signature: sig.result, publicKey: kp.publicKey, hash: "sha256" }).valid, true);
  assert.equal(core.doRsa({ action: "verify", input: "sign me altered", signature: sig.result, publicKey: kp.publicKey, hash: "sha256" }).valid, false);

  for (const type of ["ec", "ed25519"]) {
    const k = core.generateKeyPair({ type });
    const s = core.doRsa({ action: "sign", input: "hello curve", privateKey: k.privateKey, hash: "sha256" });
    assert.equal(core.doRsa({ action: "verify", input: "hello curve", signature: s.result, publicKey: k.publicKey, hash: "sha256" }).valid, true, type);
    // 中文原文 & 空串 / 换行差异测试
    const cn = core.doRsa({ action: "sign", input: "洛也幽幽", privateKey: k.privateKey, hash: "sha256" });
    assert.equal(core.doRsa({ action: "verify", input: "洛也幽幽", signature: cn.result, publicKey: k.publicKey, hash: "sha256" }).valid, true);
    assert.equal(core.doRsa({ action: "verify", input: "", signature: cn.result, publicKey: k.publicKey, hash: "sha256" }).valid, false);
    assert.equal(core.doRsa({ action: "verify", input: "洛也幽幽\n", signature: cn.result, publicKey: k.publicKey, hash: "sha256" }).valid, false);
    // 不同密钥对验签失败
    const k2 = core.generateKeyPair({ type });
    assert.equal(core.doRsa({ action: "verify", input: "洛也幽幽", signature: cn.result, publicKey: k2.publicKey, hash: "sha256" }).valid, false);
  }
});

test("Radix conversion BigInt, fractions, negative, bitwise, IEEE754", () => {
  assert.equal(base.convertRadix({ value: "255", fromBase: 10, toBase: 16 }).result, "FF");
  assert.equal(base.convertRadix({ value: "0xFF", fromBase: 16, toBase: 2 }).result, "11111111");
  assert.equal(base.convertRadix({ value: "-1100100", fromBase: 2, toBase: 16 }).result, "-64");
  assert.equal(base.convertRadix({ value: "101.101", fromBase: 2, toBase: 10 }).result, "5.625");
  assert.equal(base.convertRadix({ value: "123456789012345678901234567890", fromBase: 10, toBase: 16 }).result, "18EE90FF6C373E0EE4E3F0AD2");
  assert.equal(base.bitOperation({ op: "and", a: "0xFF0F", b: "0x0FF0", bits: 16 }).hex, "0x0F00");
  assert.equal(base.bitOperation({ op: "xor", a: "255", b: "15", bits: 8 }).dec, "240");
  const f = base.ieee754({ value: 1.0, precision: 64 });
  assert.equal(f.hex, "0x3FF0000000000000");
  assert.equal(f.exponent, "01111111111");
});

test("Codecs: Base64, URL, Unicode, Caesar, Vigenere, Morse, RailFence", () => {
  assert.equal(core.doCodec({ codec: "base64", action: "encode", input: "hello" }).result, "aGVsbG8=");
  assert.equal(core.doCodec({ codec: "base64", action: "decode", input: "aGVsbG8=" }).result, "hello");
  assert.equal(core.doCodec({ codec: "url", action: "encode", input: "a b?中" }).result, "a%20b%3F%E4%B8%AD");
  assert.equal(core.doCodec({ codec: "url", action: "decode", input: "a%20b%3F%E4%B8%AD" }).result, "a b?中");
  assert.equal(core.doCodec({ codec: "unicode", action: "encode", input: "中A😀" }).result, "\\u4e2d\\u0041\\u{1f600}");
  assert.equal(core.doCodec({ codec: "unicode", action: "decode", input: "\\u4e2d\\u0041\\u{1f600}" }).result, "中A😀");
  assert.equal(core.doCodec({ codec: "caesar", action: "encode", input: "XYZ", shift: 3 }).result, "ABC");
  assert.equal(core.doCodec({ codec: "caesar", action: "decode", input: "ABC", shift: 3 }).result, "XYZ");
  const vig = core.doCodec({ codec: "vigenere", action: "encode", input: "ATTACKATDAWN", key: "LEMON" }).result;
  assert.equal(vig, "LXFOPVEFRNHR");
  assert.equal(core.doCodec({ codec: "vigenere", action: "decode", input: vig, key: "LEMON" }).result, "ATTACKATDAWN");
  const rail = core.doCodec({ codec: "railfence", action: "encode", input: "WEAREDISCOVEREDFLEEATONCE", rails: 3 }).result;
  assert.equal(rail, "WECRLTEERDSOEEFEAOCAIVDEN");
  assert.equal(core.doCodec({ codec: "railfence", action: "decode", input: rail, rails: 3 }).result, "WEAREDISCOVEREDFLEEATONCE");
  const morse = core.doCodec({ codec: "morse", action: "encode", input: "SOS HI" }).result;
  assert.equal(core.doCodec({ codec: "morse", action: "decode", input: morse }).result, "SOS HI");
});

test("HTTP server integration (static, catalog, hash, symmetric, radix)", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await fetch(baseUrl + "/").then((r) => r.text());
    assert.match(html, /加解密与进制工具箱/);
    const cat = await fetch(baseUrl + "/api/catalog").then((r) => r.json());
    assert.equal(cat.ok, true);
    const h = await fetch(baseUrl + "/api/hash", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ algorithm: "md5", data: "123456" }),
    }).then((r) => r.json());
    assert.equal(h.data.result, "e10adc3949ba59abbe56e057f20f883e");
    const bad = await fetch(baseUrl + "/api/hash", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ algorithm: "sha256", data: "zz", dataFormat: "hex" }),
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});
