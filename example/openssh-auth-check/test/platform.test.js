"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const tls = require("node:tls");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Catalog, template, validateScheme } = require("../catalog");
const { Engine, validateTarget } = require("../engine");
const { runDriver } = require("../drivers");
const { createServer } = require("../app");

async function directory(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-security-test-"));
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function listen(t, server) {
  const sockets = new Set();
  let closing = false;
  server.on("connection", socket => { if (closing) { socket.destroy(); return; } sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise(resolve => { closing = true; server.close(resolve); for (const socket of sockets) socket.destroy(); }));
  return server.address().port;
}
async function catalog(t) { const dir = await directory(t); const catalog = new Catalog({ customDir: path.join(dir, "schemes") }); await catalog.load(); return { catalog, dir }; }
const target = extra => validateTarget({ host: "127.0.0.1", webProtocol: "http", timeoutSeconds: 1, ...extra });
const context = { signal: new AbortController().signal, phase() {}, log() {}, onProbe() {} };
async function finished(engine, id) {
  for (let i = 0; i < 200; i++) { const report = engine.get(id); if (report.finishedAt && !engine.active) return report; await delay(10); }
  throw new Error("Job did not finish");
}

test("catalog loads all builtins and imports data-only recipe durably without overriding", async t => {
  const f = await catalog(t);
  assert.equal(f.catalog.list().length, 51);
  assert.ok(f.catalog.list().every(item => item.remediation.linux && item.remediation.windows && item.flow.length));
  const recipe = template();
  await f.catalog.import(recipe);
  const fresh = new Catalog({ customDir: path.join(f.dir, "schemes") }); await fresh.load();
  assert.equal(fresh.get(recipe.id).builtin, false);
  await assert.rejects(() => f.catalog.import(recipe), /已存在/);
  for (const malicious of [
    { ...recipe, id: "../../escape" }, { ...recipe, driver: "shell" }, { ...recipe, script: "touch /tmp/x" },
    { ...recipe, options: { ...recipe.options, path: "https://other.invalid" } },
    { ...recipe, options: { ...recipe.options, path: "//other.invalid" } },
    { ...recipe, options: { ...recipe.options, method: "POST" } },
    { ...recipe, options: { ...recipe.options, headers: { Authorization: "secret" } } },
  ]) assert.throws(() => validateScheme(malicious));
});

test("malformed catalog files are reported rather than silently disappearing or crashing startup", async t => {
  const f = await catalog(t); await fs.mkdir(path.join(f.dir, "schemes"));
  await fs.writeFile(path.join(f.dir, "schemes/broken.json"), "not-json");
  await f.catalog.load();
  assert.equal(f.catalog.list().length, 51);
  assert.match(f.catalog.errors.join(""), /broken.json/);
});

test("HTTP checks use exact target/path, send no credentials, avoid redirects, and preserve minimal evidence", async t => {
  const requests = [];
  const port = await listen(t, http.createServer((req, res) => {
    requests.push({ url: req.url, method: req.method, headers: req.headers });
    if (req.url === "/redirect") { res.writeHead(302, { Location: "http://external.invalid/" }); return res.end(); }
    if (req.url === "/error") { res.writeHead(500); return res.end(); }
    if (req.url === "/safe") res.setHeader("X-Content-Type-Options", "nosniff");
    res.end("this page should not be retained");
  }));
  const scheme = validateScheme(template());
  delete scheme.options.pathInput; // This test exercises a fixed-path recipe; dynamic paths have dedicated coverage.
  const result = await runDriver(target({ webPort: port }), scheme, context);
  assert.equal(result.status, "risk");
  assert.equal(requests[0].method, "HEAD");
  assert.equal(requests[0].headers.authorization, undefined); assert.equal(requests[0].headers.cookie, undefined);
  assert.equal(JSON.stringify(result).includes("this page"), false);
  for (const checkPath of ["/redirect", "/error"]) {
    scheme.options.path = checkPath;
    assert.equal((await runDriver(target({ webPort: port }), scheme, context)).status, "unknown");
  }
  assert.equal(requests.length, 3);
  scheme.options.path = "/safe";
  assert.equal((await runDriver(target({ webPort: port }), scheme, context)).status, "clear");
});

test("GET literal rules do not export entire response bodies and oversized bodies are inconclusive", async t => {
  const port = await listen(t, http.createServer((req, res) => res.end(req.url === "/large" ? "a".repeat(70000) : "public diagnostic-marker private-page-content")));
  const scheme = template();
  delete scheme.options.pathInput;
  scheme.options.method = "GET";
  scheme.options.rules = [{ title: "diagnostic", source: "body", operator: "contains", value: "diagnostic-marker" }];
  const result = await runDriver(target({ webPort: port }), validateScheme(scheme), context);
  assert.equal(result.status, "risk");
  assert.equal(JSON.stringify(result).includes("private-page-content"), false);
  scheme.options.path = "/large";
  assert.equal((await runDriver(target({ webPort: port }), scheme, context)).status, "unknown");
});

test("SSH identification sends no authentication and logs actual completed phases", async t => {
  const f = await catalog(t), received = [];
  const port = await listen(t, net.createServer(socket => { socket.on("data", data => received.push(data)); socket.write("Welcome\r\nSSH-2.0-TestService\r\n"); }));
  const phases = [];
  const result = await runDriver(target({ sshPort: port }), f.catalog.get("ssh-service-banner"), { ...context, phase: (...data) => phases.push(data) });
  assert.equal(result.status, "observed");
  assert.equal(result.evidence.banner, "SSH-2.0-TestService");
  assert.equal(received.length, 0);
  assert.ok(phases.some(item => item[0] === 2 && item[1] === "done"));
});

test("TLS collects trust/hostname evidence without sending application data; HTTP driver keeps validation on", async t => {
  const f = await catalog(t), received = [];
  const key = await fs.readFile(path.join(__dirname, "fixtures/localhost-key.pem"));
  const cert = await fs.readFile(path.join(__dirname, "fixtures/localhost-cert.pem"));
  const server = tls.createServer({ key, cert }, socket => socket.on("data", data => received.push(data)));
  server.on("tlsClientError", () => {});
  const port = await listen(t, server);
  const scheme = f.catalog.get("tls-certificate-health");
  const mismatch = await runDriver(target({ webProtocol: "https", webPort: port }), scheme, context);
  assert.equal(mismatch.status, "risk"); assert.equal(mismatch.evidence.hostnameMatches, false);
  const privateCA = await runDriver(target({ host: "localhost", webProtocol: "https", webPort: port }), scheme, context);
  assert.equal(privateCA.status, "attention"); assert.equal(privateCA.evidence.trustedByLocalCA, false);
  assert.equal(privateCA.evidence.hostnameMatches, true);
  assert.equal(received.length, 0);
  const https = await runDriver(target({ webProtocol: "https", webPort: port }), template(), context);
  assert.equal(https.status, "unknown"); assert.equal(received.length, 0);
  assert.equal((await runDriver(target({ webProtocol: "http" }), scheme, context)).status, "not_applicable");
});

test("engine reports real progress, isolates failed schemes, persists snapshots and strips credentials", async t => {
  const f = await catalog(t);
  const engine = new Engine({ catalog: f.catalog, dataDir: path.join(f.dir, "reports"), driver: async (target, scheme, ctx) => {
    ctx.phase(0, "running", "test-start"); ctx.phase(0, "done", "test-done");
    if (scheme.id === "ssh-service-banner") throw new Error("protocol failure");
    ctx.log("info", "test-log", { password: "secret" });
    return { status: "risk", summary: "matched", evidence: { token: "secret", certificate: "evidence" } };
  } });
  await engine.init();
  const input = { target: { host: "127.0.0.1", password: "do-not-store", privateKey: "do-not-store" }, schemeIds: ["ssh-service-banner", "http-security-headers"] };
  const report = await finished(engine, engine.start(input).id);
  assert.deepEqual(report.results.map(item => item.status), ["unknown", "risk"]);
  assert.ok(report.logs.some(item => item.message === "test-done"));
  assert.equal(JSON.stringify(report).includes("secret"), false);
  assert.equal(JSON.stringify(report).includes("do-not-store"), false);
  const restored = new Engine({ catalog: f.catalog, dataDir: path.join(f.dir, "reports") }); await restored.init();
  assert.equal(restored.get(report.id).results[1].scheme.remediation.summary, report.results[1].scheme.remediation.summary);
  assert.equal(restored.get(report.id).logs.length, report.logs.length);
});

test("active authentication needs separate acknowledgement; Windows skips Linux-only CVE without network", async t => {
  const f = await catalog(t); let calls = 0;
  const engine = new Engine({ catalog: f.catalog, dataDir: path.join(f.dir, "reports"), driver: async () => { calls++; return { status: "clear", summary: "x", evidence: {} }; } }); await engine.init();
  const input = { target: { host: "127.0.0.1", username: "keyonly" }, schemeIds: ["cve-2026-123158"] };
  assert.throws(() => engine.start(input), /确认/);
  const report = await finished(engine, engine.start({ ...input, target: { ...input.target, platform: "windows" } }).id);
  assert.equal(report.results[0].status, "not_applicable"); assert.equal(calls, 0);
});

test("cancellation stops current driver and skips subsequent schemes, preventing a false clean result", async t => {
  const f = await catalog(t); let entered;
  const started = new Promise(resolve => entered = resolve);
  const engine = new Engine({ catalog: f.catalog, dataDir: path.join(f.dir, "reports"), driver: async (target, scheme, { signal }) => {
    entered(); await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return { status: "unknown", summary: "cancelled", evidence: {} };
  } }); await engine.init();
  const job = engine.start({ target: { host: "127.0.0.1" }, schemeIds: ["http-security-headers", "ssh-service-banner"] });
  await started;
  assert.throws(() => engine.start({ target: { host: "127.0.0.1" }, schemeIds: ["ssh-service-banner"] }), /运行中/);
  engine.cancel(job.id);
  const report = await finished(engine, job.id);
  assert.equal(report.status, "cancelled"); assert.ok(report.results.every(item => item.status === "cancelled"));
});

test("repair retest links old outcome, records user notes and requires identical target", async t => {
  const f = await catalog(t); let status = "risk";
  const engine = new Engine({ catalog: f.catalog, dataDir: path.join(f.dir, "reports"), driver: async () => ({ status, summary: status, evidence: {} }) }); await engine.init();
  const input = { target: { host: "127.0.0.1" }, schemeIds: ["http-security-headers"] };
  const first = await finished(engine, engine.start(input).id);
  status = "clear";
  const second = await finished(engine, engine.start({ ...input, retestOf: first.id, repairNote: "administrator changed header" }).id);
  assert.equal(second.baseline.reportId, first.id); assert.equal(second.results[0].previousStatus, "risk");
  assert.equal(second.results[0].status, "clear"); assert.equal(engine.get(first.id).results[0].status, "risk");
  assert.equal(second.repairNote, "administrator changed header");
  assert.throws(() => engine.start({ ...input, target: { host: "localhost" }, retestOf: first.id }), /相同目标/);
});

test("HTTP job API imports trusted data recipes, persists results and requires tokens for history", async t => {
  const dir = await directory(t);
  const server = createServer({ dataDir: dir, driver: async () => ({ status: "clear", summary: "no match", evidence: {} }) });
  const port = await listen(t, server), base = `http://127.0.0.1:${port}`;
  const config = await (await fetch(`${base}/api/config`)).json();
  assert.equal(config.schemes.length, 51);
  assert.equal((await fetch(`${base}/api/jobs`)).status, 403);
  const headers = { "X-Tool-Token": config.token, "Content-Type": "application/json" };
  const imported = await fetch(`${base}/api/schemes`, { method: "POST", headers, body: JSON.stringify(template()) });
  assert.equal(imported.status, 201);
  const launched = await fetch(`${base}/api/jobs`, { method: "POST", headers, body: JSON.stringify({ target: { host: "127.0.0.1" }, schemeIds: [template().id] }) });
  assert.equal(launched.status, 202);
  const job = await launched.json();
  for (let i = 0; i < 100; i++) {
    const report = await (await fetch(`${base}/api/jobs/${job.id}`, { headers })).json();
    if (report.finishedAt) { assert.equal(report.results[0].status, "clear"); break; }
    await delay(10);
  }
  assert.equal((await fetch(`${base}/data/reports/${job.id}.json`)).status, 404);
  assert.equal((await fetch(`${base}/api/jobs`, { headers })).status, 200);
});
