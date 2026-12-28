"use strict";

// Local UI-only services. No real server is inspected or modified.
// Restart with --fixed to simulate the administrator completing a header repair.
const http = require("node:http");
const net = require("node:net");
const fixed = process.argv.includes("--fixed");
const discovery = process.argv.includes("--discovery");
const web = http.createServer((req, res) => {
  if (discovery) res.setHeader("Server", "Apache/2.4.49 (local simulation)");
  if (fixed) res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.end("local-ui-diagnostic-marker\n");
});
web.listen(3937, "127.0.0.1", () => console.log(`Local HTTP fixture :3937 (${fixed ? "fixed" : "missing header"})`));
const ssh = net.createServer(socket => { socket.on("error", () => {}); socket.end("SSH-2.0-LocalUIFixture\r\n"); });
ssh.listen(3936, "127.0.0.1", () => console.log("Local banner-only fixture :3936 (no authentication)"));
