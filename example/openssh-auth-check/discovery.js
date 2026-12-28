"use strict";

// Fixed, read-only probes. Imported JSON cannot introduce executable extractors or arbitrary URLs.
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const PROFILES = ["apache", "tomcat", "openssh", "exchange", "sharepoint", "devops", "octopus", "clickhouse", "kafka-connect", "kafka", "sqlserver", "hmail", "freeswitch", "gpustack", "adaudit", "barracuda", "sonicos", "cisco", "react", "nextjs", "juneau"];
function profileFor(product) {
  for (const [pattern, profile] of [[/Apache HTTP/, "apache"], [/Tomcat/, "tomcat"], [/OpenSSH/, "openssh"], [/Exchange/, "exchange"], [/SharePoint/, "sharepoint"], [/DevOps/, "devops"], [/Octopus/, "octopus"], [/ClickHouse/, "clickhouse"], [/Kafka Connect/, "kafka-connect"], [/Kafka/, "kafka"], [/SQL Server/, "sqlserver"], [/hMailServer/, "hmail"], [/FreeSWITCH/, "freeswitch"], [/GPUStack/, "gpustack"], [/ADAudit/, "adaudit"], [/Barracuda/, "barracuda"], [/SonicOS/, "sonicos"], [/Cisco/, "cisco"], [/Next\.js/, "nextjs"], [/React/, "react"], [/Juneau/, "juneau"]]) if (pattern.test(product)) return profile;
  return null;
}
function request(target, port, protocol, requestPath, signal) {
  return new Promise(resolve => {
    let done = false, size = 0, chunks = [];
    const finish = value => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); req.destroy(); resolve(value); };
    const abort = () => finish({ error: "已取消" });
    const req = (protocol === "https" ? https : http).request({ hostname: target.host, port, path: requestPath, method: "GET", maxHeaderSize: 16384, agent: false, headers: { "User-Agent": "Server-Vulnerability-Check/4.0", Accept: "application/json,text/html,text/plain", "Accept-Encoding": "identity" } }, response => {
      const headers = response.headers;
      response.on("error", error => finish({ error: error.message }));
      response.on("data", chunk => { size += chunk.length; if (size > 65536) return finish({ status: response.statusCode, headers, body: Buffer.concat(chunks).toString("utf8"), truncated: true }); chunks.push(chunk); });
      response.on("end", () => finish({ status: response.statusCode, headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    const timer = setTimeout(() => finish({ error: "请求超时" }), Math.min(target.timeoutSeconds, 5) * 1000);
    req.on("error", error => finish({ error: error.message }));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();
    req.end();
  });
}
function tcp(target, port, payload, extract, signal) {
  return new Promise(resolve => {
    let done = false, data = Buffer.alloc(0);
    const socket = net.connect({ host: target.host, port });
    const finish = value => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); socket.destroy(); resolve(value); };
    const abort = () => finish({ error: "已取消" });
    const timer = setTimeout(() => finish({ error: "协议信息读取超时" }), Math.min(target.timeoutSeconds, 5) * 1000);
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) return abort();
    socket.on("connect", () => { if (payload) socket.write(payload); });
    socket.on("data", chunk => { data = Buffer.concat([data, chunk]); if (data.length > 8192) return finish({ error: "协议响应超过 8 KiB" }); const result = extract(data); if (result) finish(result); });
    socket.on("error", error => finish({ error: error.message }));
    socket.on("end", () => finish({ error: "服务未提供可识别的版本" }));
  });
}
function extractHttp(profile, response) {
  const { headers: h = {}, body = "", status } = response;
  if (!status || status < 200 || status >= 600) return {};
  const header = name => String(h[name] || "").slice(0, 512);
  let match, version, proof, identified = false;
  const use = (value, regex, origin) => { const m = value.match(regex); if (m) { identified = true; if (m[1]) { version = m[1]; proof = { source: origin, matched: m[0].slice(0, 240) }; } } };
  if (profile === "apache") use(header("server"), /\bApache(?:\/([\d.]+))?\b/i, "header:server");
  if (profile === "tomcat") { use(header("server"), /\b(?:Apache[ -])?Tomcat(?:\/([\d.]+))?/i, "header:server"); if (!version) use(body, /Apache Tomcat\/([0-9]+\.[0-9]+\.[0-9]+)/, "body:Tomcat version label"); }
  if (profile === "exchange") { use(header("x-owa-version"), /^(\d+\.\d+\.\d+\.\d+)$/, "header:x-owa-version"); if (!version) use(body, /\/owa\/(?:auth\/)?(\d+\.\d+\.\d+\.\d+)\//i, "body:OWA asset build"); identified ||= /Outlook|Exchange|\/owa\/auth/i.test(body); }
  if (profile === "sharepoint") use(header("microsoftsharepointteamservices"), /^(\d+\.\d+\.\d+\.\d+)/, "header:microsoftsharepointteamservices");
  if (profile === "devops") { identified = !!h["x-tfs-session"] || /Azure DevOps|Team Foundation Server/i.test(body); /* release year is not a servicing build */ }
  if (profile === "octopus" || profile === "kafka-connect" || profile === "gpustack") {
    let json; try { json = JSON.parse(body); } catch { /* HTML login is not an API version response. */ }
    if (profile === "octopus" && json && (json.Application === "Octopus Deploy" || json.Links?.Self === "/api" && /Octopus/.test(body))) { identified = true; version = json.Version; }
    if (profile === "kafka-connect" && json && typeof json.commit === "string" && typeof json.kafka_cluster_id === "string") { identified = true; version = json.version; }
    if (profile === "gpustack" && json && /gpustack/i.test(json.info?.title || "") && typeof json.openapi === "string") { identified = true; version = json.info.version; }
    if (typeof version === "string" && /^v?\d+(?:\.\d+){1,5}(?:-(?:lts|stable))?$/.test(version)) proof = { source: "body:product API JSON version", matched: version }; else version = undefined;
    identified ||= new RegExp(profile === "kafka-connect" ? "Kafka Connect" : profile, "i").test(body);
  }
  if (profile === "clickhouse" && h["x-clickhouse-query-id"]) use(body.trim(), /^(\d+\.\d+\.\d+\.\d+(?:-(?:lts|stable))?)$/, "body:SELECT version() with ClickHouse response header");
  const labels = { adaudit: /ADAudit Plus/i, barracuda: /Barracuda/i, sonicos: /SonicWall|SonicOS/i, cisco: /Cisco/i, nextjs: /__NEXT_DATA__|\/_next\//, juneau: /Apache Juneau/i, kafka: /Apache Kafka/i };
  if (labels[profile]) identified = labels[profile].test(body) || labels[profile].test(header("server"));
  if (profile === "adaudit" && identified) use(body, /(?:buildNumber|buildnumber|buildNo)["']?\s*[:=]\s*["']?(\d{4,6})\b/, "body:ADAudit build label");
  // Framework/browser React versions and arbitrary Next.js chunk hashes are deliberately not treated as RSC/server versions.
  return { identified, ...(version ? { version, proof } : {}) };
}
async function discover(target, scheme, { inputs = {}, signal, log = () => {}, cache = new Map() } = {}) {
  const profile = scheme.options.discovery;
  if (!profile) return { attempted: false, identified: false, attempts: [], reason: "未声明自动采集器" };
  const nativePorts = { sqlserver: 1433, hmail: 25, openssh: target.sshPort, freeswitch: 5060 };
  const defaults = { clickhouse: 8123, "kafka-connect": 8083, gpustack: 80, adaudit: 8081 };
  const defaultWeb = target.webPort === 443 && target.webProtocol === "https";
  const port = inputs.servicePort ? Number(inputs.servicePort) : nativePorts[profile] || (defaultWeb ? defaults[profile] : null) || target.webPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { attempted: false, identified: false, attempts: [], reason: "服务端口必须为 1–65535" };
  const protocol = inputs.serviceProtocol || (defaultWeb && defaults[profile] ? "http" : target.webProtocol);
  const key = JSON.stringify([target.host, profile, port, protocol]);
  if (cache.has(key)) { log("info", "复用本任务已采集的产品证据。", { profile, port }); return cache.get(key); }
  const operation = (async () => {
    const result = { attempted: true, profile, port, protocol, identified: false, attempts: [], version: null, collectedAt: new Date().toISOString(), limitation: "公开版本标识可能被代理改写、隐藏或保留旧号；不能远程确认回移补丁及全部配置前提。" };
    if (["openssh", "hmail", "sqlserver", "freeswitch"].includes(profile)) {
      let payload, extract;
      if (profile === "sqlserver") {
        // MS-TDS PRELOGIN: VERSION and ENCRYPTION options only; no LOGIN7, username, password or query.
        payload = Buffer.from("1201001a0000010000000b00060100110001ff00000000000000", "hex");
        payload.writeUInt16BE(payload.length, 2);
        extract = data => { if (data.length < 8) return null; const length = data.readUInt16BE(2); if (length < 9 || length > 8192) return { error: "TDS 帧长度无效" }; if (data.length < length) return null; if (data[0] !== 4) return { error: "不是 TDS PRELOGIN 响应" }; const b = data.subarray(8, length); for (let i = 0; i + 5 <= b.length && b[i] !== 255; i += 5) { const offset = b.readUInt16BE(i + 1), len = b.readUInt16BE(i + 3); if (b[i] === 0 && len === 6 && offset + len <= b.length) return { identified: true, version: `${b[offset]}.${b[offset + 1]}.${b.readUInt16BE(offset + 2)}.${b.readUInt16BE(offset + 4)}`, proof: { source: "TDS PRELOGIN VERSION", matched: b.subarray(offset, offset + 6).toString("hex") } }; } return { error: "TDS 未返回 VERSION" }; };
      } else {
        if (profile === "freeswitch") payload = Buffer.from(`OPTIONS sip:${target.host} SIP/2.0\r\nVia: SIP/2.0/TCP 127.0.0.1;branch=z9hG4bK-versioncheck\r\nFrom: <sip:versioncheck@localhost>;tag=versioncheck\r\nTo: <sip:versioncheck@localhost>\r\nCall-ID: versioncheck@localhost\r\nCSeq: 1 OPTIONS\r\nMax-Forwards: 0\r\nContent-Length: 0\r\n\r\n`);
        extract = data => { const text = data.toString("utf8"); if (!text.includes("\n")) return null; const pattern = profile === "openssh" ? /SSH-2\.0-OpenSSH_([\d.]+p\d+)/ : profile === "hmail" ? /hMailServer(?:[ /]([\d.]+))?/i : /(?:Server|User-Agent):\s*FreeSWITCH(?:-mod_sofia)?\/([\d.]+)/i; const match = text.match(pattern); if (match) return { identified: true, version: match[1], proof: { source: `${profile} public protocol banner`, matched: match[0].slice(0, 200) } }; if (profile !== "freeswitch" || text.includes("\r\n\r\n")) return { error: "公开标识未提供该产品版本" }; return null; };
      }
      const response = await tcp(target, port, payload, extract, signal); Object.assign(result, response); if (profile === "sqlserver") result.precision = "TDS major/minor/build only; subbuild is not a verified servicing revision"; result.attempts.push({ transport: "tcp", port, request: profile === "sqlserver" ? "TDS PRELOGIN (no LOGIN7)" : profile === "freeswitch" ? "SIP OPTIONS (no calls)" : "read banner only", error: response.error || null });
    } else {
      const paths = { exchange: ["/owa/", "/owa/auth/logon.aspx"], octopus: ["/api/", "/api"], clickhouse: ["/?query=SELECT%20version()"], gpustack: ["/", "/openapi.json"], adaudit: ["/", "/event/index3.do"], sharepoint: ["/"], devops: ["/"], tomcat: ["/"], "kafka-connect": ["/"] }[profile] || ["/"];
      for (const requestPath of paths) {
        if (signal?.aborted) break;
        const requestKey = JSON.stringify(["http-response", target.host, port, protocol, requestPath]);
        const reusedResponse = cache.has(requestKey);
        if (!reusedResponse) cache.set(requestKey, request(target, port, protocol, requestPath, signal));
        const response = await cache.get(requestKey);
        const found = extractHttp(profile, response);
        const url = `${protocol}://${net.isIP(target.host) === 6 ? `[${target.host}]` : target.host}:${port}${requestPath}`;
        result.attempts.push({ url, method: "GET", status: response.status || null, reusedResponse, error: response.error || null, truncated: !!response.truncated, ...(found.proof ? { proof: found.proof } : {}) });
        result.identified ||= !!found.identified;
        if (found.version) { result.version = found.version; result.proof = { url, ...found.proof }; break; }
      }
    }
    for (const attempt of result.attempts) log(attempt.error ? "warn" : "info", "自动采集请求结果", attempt);
    return result;
  })();
  cache.set(key, operation); return operation;
}
module.exports = { PROFILES, profileFor, discover, extractHttp };
