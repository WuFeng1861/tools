"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { Server } = require("ssh2");
const { runCheck, validateOptions } = require("../check");

const hostKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" });
const secondKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" });

async function fixture(t, action, key = hostKey) {
  const attempts = [], sessions = [], clients = new Set();
  const server = new Server({ hostKeys: [key] }, client => {
    clients.add(client);
    client.on("error", () => {});
    client.on("close", () => clients.delete(client));
    client.on("authentication", ctx => {
      attempts.push({ method: ctx.method, username: ctx.username, password: ctx.password });
      action(ctx);
    });
    client.on("session", (accept, reject) => { sessions.push("session"); reject(); });
  });
  server.on("error", () => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const client of clients) client.end();
    await new Promise(resolve => server.close(resolve));
  });
  return { server, attempts, sessions, input: { host: "127.0.0.1", port: server.address().port, username: "keyonly", timeoutSeconds: 2 } };
}

test("validates one target and strict connection limits", () => {
  const base = { host: "example.com", username: "test" };
  assert.equal(validateOptions(base).port, 22);
  assert.equal(validateOptions({ ...base, host: "[::1]" }).host, "::1");
  for (const host of ["a,b", "192.0.2.0/24", "http://example.com", "example.com:22", "-oProxyCommand=foo", "a\nlocalhost"]) assert.throws(() => validateOptions({ ...base, host }));
  for (const port of [0, 65536, "", 1.5]) assert.throws(() => validateOptions({ ...base, port }));
  assert.throws(() => validateOptions({ ...base, timeoutSeconds: 31 }));
  assert.throws(() => validateOptions({ ...base, username: "user\nroot" }));
  assert.throws(() => validateOptions({ ...base, expectedFingerprint: "SHA256:bad" }));
});

test("actual SSH rejection: exactly 3 password requests, no sessions or credential leakage", async t => {
  const f = await fixture(t, ctx => ctx.reject(["password"]));
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "not_observed");
  assert.deepEqual(f.attempts.map(x => Buffer.byteLength(x.password)), [32, 257, 512]);
  assert.ok(f.attempts.every(x => x.method === "password" && x.username === "keyonly"));
  assert.deepEqual(f.sessions, []);
  assert.match(report.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  assert.equal(new Set(report.attempts.map(x => x.fingerprint)).size, 1);
  for (const attempt of f.attempts) assert.equal(JSON.stringify(report).includes(attempt.password), false);
});

test("long-password success is observed and stops immediately", async t => {
  const f = await fixture(t, ctx => Buffer.byteLength(ctx.password) > 256 ? ctx.accept() : ctx.reject(["password"]));
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "bypass_observed");
  assert.equal(report.verdict.exitCode, 1);
  assert.deepEqual(report.attempts.map(x => x.status), ["rejected", "accepted"]);
  assert.equal(f.attempts.length, 2);
  assert.deepEqual(f.sessions, []);
});

test("second long probe can detect length-specific acceptance", async t => {
  const f = await fixture(t, ctx => Buffer.byteLength(ctx.password) === 512 ? ctx.accept() : ctx.reject(["password"]));
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "bypass_observed");
  assert.equal(report.attempts.length, 3);
});

test("short-password acceptance is an anomaly, not attributed to this CVE", async t => {
  const f = await fixture(t, ctx => ctx.accept());
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "baseline_anomaly");
  assert.equal(f.attempts.length, 1);
});

test("multifactor partial success is never called full login", async t => {
  const f = await fixture(t, ctx => Buffer.byteLength(ctx.password) > 256 ? ctx.reject(["publickey"], true) : ctx.reject(["password"]));
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "partial_bypass");
  assert.equal(report.attempts[1].status, "partial");
  assert.equal(f.attempts.length, 2);
});

test("unavailable password method produces inconclusive and stops", async t => {
  const f = await fixture(t, ctx => ctx.reject(["publickey"]));
  const report = await runCheck(f.input, { gapMs: 0 });
  assert.equal(report.verdict.code, "inconclusive");
  assert.equal(report.attempts[0].status, "unavailable");
  assert.equal(f.attempts.length, 1);
});

test("untrusted host key is rejected before sending a password", async t => {
  const f = await fixture(t, ctx => ctx.accept());
  const report = await runCheck({ ...f.input, expectedFingerprint: `SHA256:${"A".repeat(43)}` });
  assert.equal(report.verdict.code, "inconclusive");
  assert.equal(report.attempts[0].passwordSent, false);
  assert.match(report.attempts[0].detail, /指纹不匹配/);
  assert.equal(f.attempts.length, 0);
});

test("changed key between connections aborts long-password transmission", async t => {
  const f = await fixture(t, ctx => ctx.reject(["password"]));
  const other = await fixture(t, ctx => ctx.accept(), secondKey);
  // A TCP proxy selects a different backend after the first connection, without library internals.
  const sockets = new Set();
  let count = 0;
  const proxy = net.createServer(socket => {
    const target = net.connect(++count === 1 ? f.input.port : other.input.port, "127.0.0.1");
    for (const connection of [socket, target]) {
      sockets.add(connection); connection.on("close", () => sockets.delete(connection));
      connection.on("error", () => { socket.destroy(); target.destroy(); });
    }
    socket.pipe(target).pipe(socket);
    socket.on("close", () => target.destroy());
    target.on("close", () => socket.destroy());
  });
  proxy.listen(0, "127.0.0.1"); await once(proxy, "listening");
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => proxy.close(resolve)); });
  const report = await runCheck({ ...f.input, port: proxy.address().port }, { gapMs: 0 });
  assert.equal(report.verdict.code, "inconclusive");
  assert.equal(report.attempts.length, 2);
  assert.equal(report.attempts[1].passwordSent, false);
  assert.equal(other.attempts.length, 0);
});

test("authentication timeout is inconclusive without retries", async t => {
  const f = await fixture(t, () => {});
  const report = await runCheck({ ...f.input, timeoutSeconds: 1 }, { gapMs: 0 });
  assert.equal(report.verdict.code, "inconclusive");
  assert.match(report.attempts[0].detail, /超时/);
  assert.equal(f.attempts.length, 1);
});

test("cancellation closes the active connection and stops the sequence", async t => {
  const controller = new AbortController();
  const f = await fixture(t, () => controller.abort());
  const report = await runCheck(f.input, { gapMs: 0, signal: controller.signal });
  assert.equal(report.verdict.code, "inconclusive");
  assert.match(report.attempts[0].detail, /取消/);
  assert.equal(f.attempts.length, 1);
});

test("CLI emits parseable JSON and a detection exit code against real local SSH", async t => {
  const f = await fixture(t, ctx => ctx.password.length > 256 ? ctx.accept() : ctx.reject(["password"]));
  const child = spawn(process.execPath, [path.join(__dirname, "../cli.js"), "--host", f.input.host, "--port", String(f.input.port), "--user", f.input.username, "--json"], { windowsHide: true });
  let output = "", errors = "";
  child.stdout.on("data", chunk => output += chunk);
  child.stderr.on("data", chunk => errors += chunk);
  const [code] = await once(child, "close");
  assert.equal(code, 1, errors);
  assert.equal(JSON.parse(output).verdict.code, "bypass_observed");
});
