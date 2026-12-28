"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { createServer } = require("../app");

async function fixture(t, check = async () => ({ verdict: { code: "stub" } })) {
  const server = createServer({ check });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(`${base}/api/config`)).json();
  const post = (body, extra = {}) => fetch(`${base}/api/check`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Tool-Token": token, ...extra }, body: JSON.stringify(body),
  });
  return { base, post, token };
}

const input = { host: "127.0.0.1", username: "keyonly" };

test("HTTP API checks token, origin, host, request format and target before any SSH activity", async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return { ok: true }; });
  assert.equal((await f.post(input, { "X-Tool-Token": "wrong" })).status, 403);
  assert.equal((await f.post(input, { Origin: "https://evil.invalid" })).status, 403);
  const hostStatus = await new Promise((resolve, reject) => {
    const request = http.get(`${f.base}/api/config`, { headers: { Host: "evil.invalid" } }, response => { response.resume(); resolve(response.statusCode); });
    request.on("error", reject);
  });
  assert.equal(hostStatus, 403);
  assert.equal((await f.post(input, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await f.post({ ...input, host: "192.0.2.0/24" })).status, 400);
  assert.equal((await f.post({ ...input, padding: "a".repeat(9000) })).status, 413);
  assert.equal(calls, 0);
  assert.equal((await f.post(input)).status, 200);
  assert.equal(calls, 1);
});

test("static whitelist exposes no source, dependency files or traversal paths", async t => {
  const f = await fixture(t);
  for (const url of ["/", "/index.html", "/front.js", "/styles.css"]) assert.equal((await fetch(f.base + url)).status, 200);
  for (const url of ["/check.js", "/app.js", "/package.json", "/node_modules/ssh2/package.json", "/%2e%2e/README.md"]) assert.equal((await fetch(f.base + url)).status, 404);
  const response = await fetch(f.base);
  assert.match(response.headers.get("Content-Security-Policy"), /default-src 'self'/);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

test("concurrent checks are rejected and busy flag clears on completion", async t => {
  let release, entered;
  const started = new Promise(resolve => entered = resolve);
  const f = await fixture(t, async () => { entered(); await new Promise(resolve => release = resolve); return { ok: true }; });
  const pending = f.post(input);
  await started;
  assert.equal((await f.post(input)).status, 409);
  release();
  assert.equal((await pending).status, 200);
});

test("HTTP disconnect aborts backend work", async t => {
  let entered, cancelled;
  const started = new Promise(resolve => entered = resolve);
  const stopped = new Promise(resolve => cancelled = resolve);
  const f = await fixture(t, async (value, { signal }) => {
    entered();
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    cancelled();
    return {};
  });
  const controller = new AbortController();
  const pending = fetch(`${f.base}/api/check`, { method: "POST", headers: { "Content-Type": "application/json", "X-Tool-Token": f.token }, body: JSON.stringify(input), signal: controller.signal }).catch(error => error.name);
  await started; controller.abort();
  assert.equal(await pending, "AbortError");
  await stopped;
});
