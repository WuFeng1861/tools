"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { runCheck, validateOptions } = require("./check");
const { Catalog, template } = require("./catalog");
const { Engine } = require("./engine");

function createServer({ check = runCheck, dataDir = path.join(__dirname, "data"), driver } = {}) {
  const token = crypto.randomBytes(32).toString("hex");
  const catalog = new Catalog({ customDir: path.join(dataDir, "schemes") });
  const engine = new Engine({ catalog, dataDir: path.join(dataDir, "reports"), driver });
  const ready = catalog.load().then(() => engine.init());
  ready.catch(() => {});
  let legacyBusy = false, importing = false;
  const files = { "/": ["index.html", "text/html"], "/index.html": ["index.html", "text/html"], "/styles.css": ["styles.css", "text/css"], "/front.js": ["front.js", "text/javascript"] };
  const server = http.createServer(async (req, res) => {
    const json = (data, status = 200) => {
      if (res.destroyed) return;
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(data));
    };
    try {
      const allowedHosts = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`];
      if (!allowedHosts.includes(req.headers.host)) return json({ error: "不允许的本机地址。" }, 403);
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json({ error: "仅允许本工具页面调用。" }, 403);
      const url = new URL(req.url, `http://${req.headers.host}`);
      await ready;
      if (req.method === "GET" && url.pathname === "/api/config") return json({ token, schemes: catalog.list(), catalogErrors: catalog.errors });
      if (req.method === "GET" && files[url.pathname]) {
        const [file, type] = files[url.pathname];
        const content = await fs.readFile(path.join(__dirname, file));
        res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'" });
        return res.end(content);
      }
      if (!url.pathname.startsWith("/api/")) return json({ error: "接口不存在。" }, 404);
      // Every report/catalog endpoint requires a page token, including GET; no CORS is enabled.
      if (req.headers["x-tool-token"] !== token) return json({ error: "页面令牌无效，请刷新。" }, 403);
      const jobMatch = /^\/api\/jobs\/([a-f0-9-]{36})(\/cancel)?$/.exec(url.pathname);
      if (req.method === "GET" && url.pathname === "/api/jobs") return json({ jobs: engine.list() });
      if (req.method === "GET" && url.pathname === "/api/template") return json(template());
      if (req.method === "GET" && jobMatch && !jobMatch[2]) {
        try { return json(engine.get(jobMatch[1])); } catch (error) { return json({ error: error.message }, 404); }
      }
      if (req.method !== "POST" || !["/api/check", "/api/jobs", "/api/schemes"].includes(url.pathname) && !(jobMatch && jobMatch[2])) return json({ error: "接口不存在。" }, 404);
      if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return json({ error: "请求必须使用 JSON。" }, 415);
      const limit = url.pathname === "/api/check" ? 8192 : 70000;
      if (Number(req.headers["content-length"]) > limit) { req.resume(); return json({ error: "请求过大。" }, 413); }
      let size = 0;
      const chunks = [];
      for await (const chunk of req) { size += chunk.length; if (size > limit) return json({ error: "请求过大。" }, 413); chunks.push(chunk); }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("JSON 应为对象。"); }
      catch { return json({ error: "无效 JSON 请求。" }, 400); }
      if (jobMatch && jobMatch[2]) {
        try { engine.cancel(jobMatch[1]); return json({ ok: true }); } catch (error) { return json({ error: error.message }, 409); }
      }
      if (url.pathname === "/api/schemes") {
        if (importing || engine.active || legacyBusy) return json({ error: "检测或导入正在进行，请稍后。" }, 409);
        importing = true;
        try { return json({ scheme: await catalog.import(input), schemes: catalog.list() }, 201); }
        catch (error) { return json({ error: error.message }, 400); }
        finally { importing = false; }
      }
      if (legacyBusy || engine.active || importing) return json({ error: "已有检测进行中，请等待结束。" }, 409);
      if (url.pathname === "/api/jobs") {
        try { return json(engine.start(input), 202); } catch (error) { return json({ error: error.message }, 400); }
      }
      // Compatibility endpoint for v1 integrations; no administrative command execution.
      try { input = validateOptions(input); } catch (error) { return json({ error: error.message }, 400); }
      if (res.destroyed) return;
      legacyBusy = true;
      const controller = new AbortController();
      const cancel = () => { if (!res.writableEnded) controller.abort(); };
      res.once("close", cancel);
      try { json(await check(input, { signal: controller.signal })); }
      finally { legacyBusy = false; res.removeListener("close", cancel); }
    } catch (error) { json({ error: `操作失败：${String(error.message).slice(0, 300)}` }, 500); }
  });
  server.requestTimeout = 10000; server.headersTimeout = 5000;
  server.on("close", () => { if (engine.active) engine.cancel(engine.active.id); });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.TOOL_PORT || 3912);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("TOOL_PORT 无效。");
  const server = createServer();
  server.on("error", error => { console.error(`工具启动失败：${error.message}`); process.exitCode = 1; });
  server.listen(port, "127.0.0.1", () => console.log(`服务器漏洞检测：http://127.0.0.1:${port}`));
}

module.exports = { createServer };
