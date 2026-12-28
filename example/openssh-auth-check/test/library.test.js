"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Catalog, validateScheme, template } = require("../catalog");
const { validateInputDefinitions, collectInputs } = require("../inputs");
const { parseVersion, compareVersions } = require("../advisory");
const { Engine, validateTarget } = require("../engine");
const { runDriver } = require("../drivers");

async function setup(t, driver) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "server-library-test-"));
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const catalog = new Catalog({ customDir: path.join(dir, "schemes") }); await catalog.load();
  const engine = new Engine({ catalog, dataDir: path.join(dir, "reports"), driver }); await engine.init();
  return { catalog, engine };
}
async function completed(engine, id) {
  for (let i = 0; i < 200; i++) { const report = engine.get(id); if (report.finishedAt && !engine.active) return report; await delay(10); }
  throw new Error("job did not complete");
}
const context = inputs => ({ signal: new AbortController().signal, inputs, phase() {}, log() {} });
const target = validateTarget({ host: "192.0.2.10" });

test("curated library has exactly 30 real distinct CVE plans, 10 RCE + 20 other, recent dates and primary sources", async t => {
  const { catalog } = await setup(t), all = catalog.list();
  const entries = all.filter(item => item.collection?.cve.startsWith("CVE-2026-"));
  assert.equal(all.length, 51); assert.equal(entries.length, 30);
  assert.equal(new Set(entries.map(item => item.collection.cve)).size, 30);
  assert.equal(entries.filter(item => item.collection.group === "rce").length, 10);
  assert.equal(entries.filter(item => item.collection.group === "other").length, 20);
  for (const entry of entries) {
    assert.ok(entry.collection.published >= "2026-10-28" && entry.collection.published <= "2026-11-13");
    assert.equal(entry.collection.verifiedAt, "2026-11-13");
    assert.ok(entry.sources.some(url => url.includes("cve.org") || url.includes("microsoft.com") || url.includes("apache.org")));
    assert.ok(entry.inputs.length && entry.remediation.linux.length && entry.remediation.windows.length);
    assert.equal(entry.driver, entry.id === "cve-2026-123158" ? "openssh-long-password" : "advisory-assessment");
  }
});

test("input schema rejects credential collection, duplicates and invalid conditional dependencies", () => {
  for (const field of [
    { id: "password", label: "Login", type: "text" }, { id: "key", label: "SSH 私钥", type: "textarea" },
    { id: "field", label: "Value", type: "password" },
  ]) assert.throws(() => validateInputDefinitions([field]));
  const field = { id: "version", label: "Version", type: "text" };
  assert.throws(() => validateInputDefinitions([field, field]));
  assert.throws(() => validateInputDefinitions([{ ...field, requiredWhen: { field: "missing", equals: "yes" } }]));
  assert.throws(() => validateInputDefinitions([{ ...field, targetKey: "privateKey" }]));
});

test("conditional inputs enforce version only for installed products and retain only declared fields", async t => {
  const { catalog } = await setup(t), scheme = catalog.get("cve-2026-126187");
  assert.ok(collectInputs(scheme, {}).errors.some(item => item.field === "installed"));
  assert.ok(collectInputs(scheme, { installed: "yes" }).errors.some(item => item.field === "productVersion"));
  const result = collectInputs(scheme, { installed: "no", password: "must-not-retain", privateKey: "must-not-retain" });
  assert.equal(result.errors.length, 0);
  assert.equal(JSON.stringify(result).includes("must-not-retain"), false);
  assert.ok(collectInputs(scheme, { installed: "forged-option" }).errors.length);
});

test("missing input is visible in workflow and logs without invoking the driver; other plans still run", async t => {
  let calls = 0;
  const { engine } = await setup(t, async () => { calls++; return { status: "observed", summary: "fixture", evidence: {} }; });
  delete engine.catalog.items.get("cve-2026-126187").options.discovery;
  const report = await completed(engine, engine.start({ target: { host: "192.0.2.10" }, schemeIds: ["cve-2026-126187", "ssh-service-banner"] }).id);
  assert.equal(calls, 1); assert.equal(report.results[0].status, "needs_input");
  assert.equal(report.results[0].steps[0].status, "needs_input");
  assert.ok(report.results[0].steps.slice(1).every(step => step.status === "skipped"));
  assert.ok(report.logs.some(item => item.details?.missingInputs));
});

test("version parser accepts numeric branches and documented stable suffixes, never lexicographic or prerelease guesses", () => {
  assert.equal(compareVersions("19.1.10", "19.1.9"), 1);
  assert.equal(compareVersions("15.02.2562.057", "15.2.2562.57"), 0);
  assert.equal(compareVersions("26.10.3.7-stable", "26.10.3.7"), 0);
  assert.equal(compareVersions("10.6p2", "10.6p1"), 1);
  assert.equal(parseVersion("6.2.22-pre2"), null);
  assert.equal(parseVersion("2.1(2b)"), null);
  assert.equal(parseVersion("2025 Patch 9"), null);
});

test("RCE advisory matching is applicability only, patched declarations do not claim verified safety or root", async t => {
  const { catalog } = await setup(t), scheme = catalog.get("cve-2026-126187");
  delete scheme.options.discovery;
  const affected = { installed: "yes", productVersion: "19.1.9", preconditions: "yes", patchState: "not-fixed", vendorAssessment: "unknown" };
  const result = await runDriver(target, scheme, context(affected));
  assert.equal(result.status, "attention"); assert.equal(result.evidence.exploitTested, false); assert.equal(result.evidence.remoteRootVerified, false);
  const claimed = await runDriver(target, scheme, context({ ...affected, patchState: "backport" }));
  assert.equal(claimed.status, "observed");
  const unknown = await runDriver(target, scheme, context({ ...affected, productVersion: "19.1.9-custom-vendor" }));
  assert.equal(unknown.status, "unknown");
  const fixedBoundary = await runDriver(target, scheme, context({ ...affected, productVersion: "19.1.10" }));
  assert.equal(fixedBoundary.status, "unknown"); // No false global safety claim outside captured ranges.
});

test("input-only assessments never open remote connections and honor user not-installed / unknown states", async t => {
  const { catalog } = await setup(t), scheme = catalog.get("cve-2026-116779");
  delete scheme.options.discovery;
  assert.equal((await runDriver(target, scheme, context({ installed: "no" }))).status, "not_applicable");
  assert.equal((await runDriver(target, scheme, context({ installed: "unknown" }))).status, "needs_input");
});

test("retest can fill missing inputs, records input changes and preserves original report", async t => {
  const { engine } = await setup(t);
  delete engine.catalog.items.get("cve-2026-126187").options.discovery;
  const base = { target: { host: "192.0.2.10" }, schemeIds: ["cve-2026-126187"] };
  const first = await completed(engine, engine.start(base).id);
  assert.equal(first.results[0].status, "needs_input");
  const second = await completed(engine, engine.start({ ...base, retestOf: first.id, schemeInputs: { "cve-2026-126187": { installed: "yes", productVersion: "19.0.8", preconditions: "yes" } } }).id);
  assert.equal(second.results[0].status, "attention");
  assert.ok(second.baseline.inputChanges[base.schemeIds[0]].includes("productVersion"));
  assert.equal(engine.get(first.id).results[0].status, "needs_input");
  assert.equal(engine.get(first.id).schemeInputs[base.schemeIds[0]].productVersion, "");
});

test("OpenSSH missing account can be supplied per plan on a later retest without changing server identity", async t => {
  let calls = 0;
  const { engine } = await setup(t, async (target, scheme, context) => {
    calls++; assert.equal(context.inputs.testUsername, "keyonly");
    return { status: "unknown", summary: "fixture only; no authentication attempted", evidence: {} };
  });
  const input = { target: { host: "192.0.2.10" }, schemeIds: ["cve-2026-123158"], allowAuthProbe: true };
  const before = await completed(engine, engine.start(input).id);
  assert.equal(before.results[0].status, "needs_input"); assert.equal(calls, 0);
  const after = await completed(engine, engine.start({ ...input, retestOf: before.id, retestReason: "information-update", schemeInputs: { "cve-2026-123158": { testUsername: "keyonly" } } }).id);
  assert.equal(after.results[0].status, "unknown"); assert.equal(calls, 1);
  assert.equal(after.baseline.reason, "information-update");
  assert.deepEqual(after.target, before.target);
});

test("HTTP path input reaches only the selected server and rejects cross-host URLs before any request", async t => {
  const requests = [];
  const server = http.createServer((req, res) => { requests.push(req.url); res.setHeader("X-Content-Type-Options", "nosniff"); res.end(); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const scheme = template(); scheme.inputs = [{ id: "checkPath", label: "检测路径", type: "text", required: true }]; scheme.options.pathInput = "checkPath";
  validateScheme(scheme);
  const local = validateTarget({ host: "127.0.0.1", webProtocol: "http", webPort: server.address().port });
  const result = await runDriver(local, scheme, context({ checkPath: "/user-selected" }));
  assert.equal(result.status, "clear"); assert.deepEqual(requests, ["/user-selected"]);
  for (const checkPath of ["//external.invalid/path", "https://external.invalid/", "/path\r\nHost:external.invalid"]) assert.equal((await runDriver(local, scheme, context({ checkPath }))).status, "unknown");
  assert.equal(requests.length, 1);
});
