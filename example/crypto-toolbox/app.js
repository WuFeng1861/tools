"use strict";

const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const core = require("./crypto-core");
const base = require("./base-convert");

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/front.js": ["front.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["theme.js", "text/javascript; charset=utf-8"],
};

function writeSystemClipboard(text) {
  return new Promise((resolve) => {
    const tmpFile = path.join(os.tmpdir(), `ctb_clip_${Date.now()}_${Math.random().toString(36).slice(2)}.txt`);
    try { fs.writeFileSync(tmpFile, String(text), "utf8"); }
    catch (e) { return resolve({ ok: false, error: e.message }); }
    const cleanup = () => { try { fs.unlinkSync(tmpFile); } catch {} };

    if (process.platform === "win32") {
      const psExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const script = `Add-Type -AssemblyName System.Windows.Forms; $t = [System.IO.File]::ReadAllText('${tmpFile.replace(/'/g, "''")}', [System.Text.Encoding]::UTF8); [System.Windows.Forms.Clipboard]::SetText($t)`;
      execFile(psExe, ["-NoProfile", "-STA", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, timeout: 8000 }, (err) => {
        cleanup();
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
      return;
    }
    if (process.platform === "linux") {
      // 优先 xclip / xsel / wl-copy，通过 stdin 传入，避免临时文件问题
      fs.unlink(tmpFile, () => {});
      const candidates = process.env.WAYLAND_DISPLAY
        ? [["wl-copy", []], ["xclip", ["-selection", "clipboard"]], ["xsel", ["-ib"]]]
        : [["xclip", ["-selection", "clipboard"]], ["xsel", ["-ib"]], ["wl-copy", []]];
      const tryNext = (idx) => {
        if (idx >= candidates.length) return resolve({ ok: false, error: "未找到 xclip / xsel / wl-copy" });
        const [cmd, args] = candidates[idx];
        const child = execFile(cmd, args, { timeout: 5000 }, (err) => {
          if (err) tryNext(idx + 1);
          else resolve({ ok: true });
        });
        child.stdin.on("error", () => {});
        child.stdin.end(String(text), "utf8");
      };
      tryNext(0);
      return;
    }
    cleanup();
    resolve({ ok: false, error: "当前平台暂不支持后端剪贴板写入" });
  });
}

function createServer() {
  const server = http.createServer((req, res) => {
    const json = (data, status = 200) => {
      if (res.writableEnded) return;
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(JSON.stringify(data));
    };

    try {
      const port = server.address() && server.address().port;
      const host = req.headers.host || "";
      if (port && ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) {
        return json({ ok: false, error: "非法的本机 Host" }, 403);
      }
      const url = new URL(req.url, `http://${host || "localhost"}`);

      if (req.method === "GET" && STATIC_FILES[url.pathname]) {
        const [file, mime] = STATIC_FILES[url.pathname];
        res.writeHead(200, {
          "Content-Type": mime,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'",
        });
        return fs.createReadStream(path.join(__dirname, file)).pipe(res);
      }

      if (req.method === "GET" && url.pathname === "/api/catalog") {
        return json({
          ok: true,
          hashes: core.catalogHashGroups(),
          symmetric: core.catalogSymmetric(),
        });
      }

      if (!url.pathname.startsWith("/api/")) {
        return json({ ok: false, error: "接口不存在" }, 404);
      }
      if (req.method !== "POST") return json({ ok: false, error: "请使用 POST 请求" }, 405);
      if (req.headers["content-type"] && !req.headers["content-type"].startsWith("application/json")) {
        return json({ ok: false, error: "Content-Type 必须是 application/json" }, 415);
      }

      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        raw += chunk;
        if (raw.length > 16 * 1024 * 1024 && !res.writableEnded) {
          json({ ok: false, error: "输入内容过大（上限 16 MB）" }, 413);
          req.destroy();
        }
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        let body = {};
        if (raw.trim()) {
          try { body = JSON.parse(raw); }
          catch { return json({ ok: false, error: "请求体不是有效的 JSON" }, 400); }
        }
        try {
          if (url.pathname === "/api/copy") {
            const text = String(body.text ?? "");
            if (text.length > 4 * 1024 * 1024) throw new Error("复制内容过大");
            return writeSystemClipboard(text).then((r) => {
              if (r.ok) return json({ ok: true, data: { method: "native" } });
              return json({ ok: false, error: r.error || "剪贴板写入失败" }, 500);
            });
          }
          const t0 = Date.now();
          let data;
          switch (url.pathname) {
            case "/api/hash": data = core.doHash(body); break;
            case "/api/multi-hash": data = core.doMultiHash(body); break;
            case "/api/symmetric": data = core.doSymmetric(body); break;
            case "/api/secret": data = core.generateSecret(body); break;
            case "/api/pbkdf2": data = core.doPbkdf2(body); break;
            case "/api/rsa": data = core.doRsa(body); break;
            case "/api/keypair": data = core.generateKeyPair(body); break;
            case "/api/codec": data = core.doCodec(body); break;
            case "/api/radix": data = base.convertRadix(body); break;
            case "/api/radix-all": data = { rows: base.convertAllBases(body.value) }; break;
            case "/api/radix-auto": data = base.autoConvert(body); break;
            case "/api/bitwise": data = base.bitOperation(body); break;
            case "/api/ascii-base": data = base.asciiBaseConvert(body); break;
            case "/api/ieee754": data = base.ieee754(body); break;
            default:
              return json({ ok: false, error: "接口不存在" }, 404);
          }
          return json({ ok: true, data, elapsedMs: Date.now() - t0 });
        } catch (err) {
          return json({ ok: false, error: err && err.message ? err.message : String(err) }, 400);
        }
      });
    } catch (err) {
      return json({ ok: false, error: err.message || "服务器错误" }, 500);
    }
  });
  server.requestTimeout = 120000;
  return server;
}

if (require.main === module) {
  const server = createServer();
  const targetPort = Number(process.env.TOOL_PORT) || 3942;
  server.listen(targetPort, "127.0.0.1", () => {
    console.log(`[crypto-toolbox] listening on http://127.0.0.1:${server.address().port}`);
  });
}

module.exports = { createServer };
