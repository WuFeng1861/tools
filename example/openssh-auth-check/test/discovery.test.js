"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Catalog, validateScheme } = require("../catalog");
const { Engine, validateTarget } = require("../engine");
const { runDriver } = require("../drivers");
const { discover, extractHttp } = require("../discovery");
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "automatic-cve-"));
  assert.equal(path.dirname(dir), os.tmpdir());
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const catalog = new Catalog({ customDir: path.join(dir, "schemes") }); await catalog.load();
  const engine = new Engine({ catalog, dataDir: path.join(dir, "reports") }); await engine.init();
  return { catalog, engine };
}
async function listen(t, server) {
  const sockets = new Set(); server.on("connection", s => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); for (const s of sockets) s.destroy(); }));
  return server.address().port;
}
async function finished(engine, id) { for (let i = 0; i < 300; i++) { if (engine.get(id).finishedAt && !engine.active) return engine.get(id); await delay(10); } throw new Error("job timeout"); }
const target = port => validateTarget({ host: "127.0.0.1", webPort: port, webProtocol: "http", timeoutSeconds: 1 });
const context = inputs => ({ inputs, phase() {}, log() {}, signal: new AbortController().signal });

test("48 distinct CVEs: original 30 retained and exactly 3 extra for every year 2020–2025; all advisory plans try automatic collection", async t => {
  const { catalog } = await fixture(t), entries = catalog.list().filter(s => s.collection);
  assert.equal(entries.length, 48); assert.equal(new Set(entries.map(s => s.id)).size, 48);
  for (let year = 2020; year <= 2025; year++) assert.equal(entries.filter(s => s.collection.year === String(year)).length, 3);
  assert.equal(entries.filter(s => s.options.discovery).length, 47);
  assert.deepEqual(catalog.errors, []);
  const scheme = catalog.get("cve-2021-41773"); delete scheme.builtin; scheme.options.discovery = "custom-script";
  assert.throws(() => validateScheme(scheme), /采集器/);
});

test("automatic-first engine fills missing required version, reuses one request across CVEs, preserves source and retests with fresh evidence", async t => {
  const { engine } = await fixture(t); let version = "2.4.49", hits = 0;
  const port = await listen(t, http.createServer((req, res) => { hits++; assert.equal(req.method, "GET"); assert.equal(req.url, "/"); assert.equal(req.headers.authorization, undefined); assert.equal(req.headers.cookie, undefined); res.setHeader("Server", `Apache/${version} (vendor)`); res.setHeader("Set-Cookie", "must-not-save"); res.end("private-page-must-not-save"); }));
  const input = { target: target(port), schemeIds: ["cve-2021-41773", "cve-2021-42013", "cve-2021-30640"] };
  const first = await finished(engine, engine.start(input).id);
  assert.equal(hits, 1);
  for (const result of first.results.slice(0, 2)) { assert.equal(result.status, "attention"); assert.equal(result.inputErrors.length, 0); assert.equal(result.resolvedInputs.productVersion, "2.4.49"); assert.equal(result.evidence.versionSource, "external-response"); assert.equal(result.evidence.exploitTested, false); assert.equal(result.steps[0].status, "done"); }
  assert.equal(first.results[2].status, "needs_input"); assert.equal(first.results[2].evidence.automatic.attempts[0].reusedResponse, true);
  assert.match(first.results[0].evidence.automatic.proof.url, /127\.0\.0\.1/);
  assert.equal(JSON.stringify(first).includes("must-not-save"), false);
  version = "2.4.51";
  const after = await finished(engine, engine.start({ ...input, schemeIds: [input.schemeIds[0]], retestOf: first.id }).id);
  assert.equal(hits, 2); assert.equal(after.results[0].status, "observed");
  assert.equal(after.results[0].previousStatus, "attention"); assert.equal(engine.get(first.id).results[0].resolvedInputs.productVersion, "2.4.49");
});

test("unavailable public version yields needs_input after real requests; unrelated versions and redirects are not safety evidence", async t => {
  const { catalog } = await fixture(t); let hits = 0;
  const port = await listen(t, http.createServer((req, res) => { hits++; res.writeHead(302, { Location: "http://outside.invalid", Server: "nginx/1.24.0" }); res.end('<script src="/_next/chunk.js"></script> version: 19.1.9'); }));
  const result = await runDriver(target(port), catalog.get("cve-2026-126187"), context({}));
  assert.equal(hits, 1); assert.equal(result.status, "needs_input"); assert.equal(result.evidence.automatic.attempted, true); assert.equal(result.evidence.automatic.version, null); assert.ok(result.inputErrors.some(e => e.field === "installed"));
  // An explicit product-version header remains useful on an access-denied page; it is version evidence, not a security pass.
  assert.equal(extractHttp("apache", { status: 401, headers: { server: "Apache/2.4.49" }, body: "" }).version, "2.4.49");
});

test("structured public APIs distinguish product versions from arbitrary JSON; ClickHouse sends SELECT version only", async t => {
  const { catalog } = await fixture(t); const calls = [];
  const port = await listen(t, http.createServer((req, res) => { calls.push(req.url); res.setHeader("Content-Type", "application/json"); if (req.url === "/?query=SELECT%20version()") { res.setHeader("X-ClickHouse-Query-Id", "synthetic"); return res.end("26.10.2.1\n"); } res.end(JSON.stringify({ version: "4.3.0", commit: "abc", kafka_cluster_id: "synthetic" })); }));
  const kafka = await runDriver(target(port), catalog.get("cve-2026-115644"), context({}));
  assert.equal(kafka.status, "attention"); assert.equal(kafka.evidence.automatic.version, "4.3.0");
  const click = await runDriver(target(port), catalog.get("cve-2026-116366"), context({})); assert.equal(click.status, "attention");
  assert.deepEqual(calls, ["/", "/?query=SELECT%20version()"]);
  assert.equal(extractHttp("kafka-connect", { status: 200, body: '{"version":"4.3.0"}' }).version, undefined);
  assert.equal(extractHttp("octopus", { status: 200, body: '{"Application":"Octopus Deploy","Version":"2026.2.10000"}' }).version, "2026.2.10000");
  assert.equal(extractHttp("gpustack", { status: 200, body: '{"openapi":"3.1.0","info":{"title":"GPUStack","version":"2.1.0"}}' }).version, "2.1.0");
  assert.equal(extractHttp("gpustack", { status: 200, body: '{"openapi":"3.1.0","info":{"title":"Other App","version":"2.1.0"}}' }).version, undefined);
});

test("SSH version discovery reads banner without authentication or client data", async t => {
  const { catalog } = await fixture(t); let received = 0;
  const port = await listen(t, net.createServer(socket => { socket.on("data", b => { received += b.length; }); socket.write("SSH-2.0-OpenSSH_9.7p1 Ubuntu-vendor\r\n"); }));
  const scheme = catalog.get("cve-2024-6387");
  const result = await runDriver(target(443), scheme, context({ servicePort: String(port) }));
  assert.equal(result.status, "attention"); assert.equal(received, 0); assert.equal(result.evidence.automatic.version, "9.7p1");
});

test("TDS prelogin collects build with no LOGIN7, query or credentials, never claims complete servicing verification", async t => {
  const { catalog } = await fixture(t); const packets = [];
  const port = await listen(t, net.createServer(socket => socket.on("data", b => { packets.push(b); assert.equal(b[0], 0x12); assert.equal(b.readUInt16BE(2), b.length); const payload = Buffer.from([0, 0, 6, 0, 6, 255, 15, 0, 8, 150, 0, 0]); const header = Buffer.from([4, 1, 0, 20, 0, 0, 1, 0]); socket.write(Buffer.concat([header, payload])); })));
  const result = await runDriver(target(443), catalog.get("cve-2026-116934"), context({ servicePort: String(port) }));
  assert.equal(packets.length, 1); assert.equal(result.evidence.automatic.version, "15.0.2198.0"); assert.equal(result.status, "attention"); assert.match(result.evidence.automatic.precision, /subbuild/);
});

test("manual conflict is surfaced, not silently overwritten; user not-installed does not probe", async t => {
  const { catalog } = await fixture(t); let hits = 0;
  const port = await listen(t, http.createServer((req, res) => { hits++; res.setHeader("Server", "Apache/2.4.49"); res.end(); }));
  const scheme = catalog.get("cve-2021-41773");
  const result = await runDriver(target(port), scheme, context({ installed: "yes", productVersion: "2.4.51", patchState: "backport" }));
  assert.equal(result.status, "attention"); assert.deepEqual(result.evidence.versionConflict, { automatic: "2.4.49", user: "2.4.51" });
  assert.equal((await runDriver(target(port), scheme, context({ installed: "no" }))).status, "not_applicable"); assert.equal(hits, 1);
});

test("cancelling an in-flight discovery ends connection and skips subsequent CVEs", async t => {
  const { engine } = await fixture(t); let connected;
  const started = new Promise(resolve => { connected = resolve; });
  const port = await listen(t, http.createServer(() => connected()));
  const job = engine.start({ target: target(port), schemeIds: ["cve-2021-41773", "cve-2021-42013"] });
  await started; engine.cancel(job.id);
  const result = await finished(engine, job.id); assert.equal(result.status, "cancelled"); assert.ok(result.results.every(r => r.status === "cancelled"));
});

test("invalid port never falls back silently; bounded body and failed collection cannot return clear", async t => {
  const { catalog } = await fixture(t); let hits = 0;
  const port = await listen(t, http.createServer((req, res) => { hits++; res.end("x".repeat(100000)); }));
  const scheme = catalog.get("cve-2026-126187");
  const invalid = await runDriver(target(port), scheme, context({ servicePort: "0" })); assert.equal(invalid.status, "needs_input"); assert.equal(hits, 0); assert.equal(invalid.inputErrors[0].field, "servicePort");
  const data = await discover(target(port), scheme, context({})); assert.equal(data.attempts[0].truncated, true); assert.equal(data.version, null); assert.equal(hits, 1);
});
