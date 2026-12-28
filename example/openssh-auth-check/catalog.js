"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { validateInputDefinitions } = require("./inputs");
const { parseVersion } = require("./advisory");
const { PROFILES } = require("./discovery");

const DRIVERS = ["openssh-long-password", "tcp-banner", "tls-certificate", "http-response", "advisory-assessment"];
const text = (value, limit = 4000) => typeof value === "string" && value.length > 0 && value.length <= limit;
const list = (value, max = 20) => Array.isArray(value) && value.length <= max && value.every(item => text(item));

function validateScheme(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("方案必须是 JSON 对象。");
  if (Buffer.byteLength(JSON.stringify(value)) > 65536) throw new Error("方案文件超过 64 KiB。");
  // No code, shell commands, credentials or arbitrary modules are executed by imported schemes.
  const allowed = ["schemaVersion", "id", "name", "version", "severity", "category", "description", "driver", "platforms", "flow", "limitations", "sources", "options", "remediation", "inputs", "collection", "tags"];
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error("方案含有未支持字段；不支持脚本、登录凭据或自定义可执行代码。");
  if (value.schemaVersion !== 1 || !/^[a-z][a-z0-9-]{2,63}$/.test(value.id || "")) throw new Error("schemaVersion 应为 1，id 应为 3–64 位小写字母、数字或连字符。");
  if (!text(value.name, 100) || !text(value.version, 40) || !text(value.description)) throw new Error("请填写 name、version 和 description。");
  if (!DRIVERS.includes(value.driver)) throw new Error(`不支持的检测驱动：${value.driver}`);
  validateInputDefinitions(value.inputs);
  if (value.tags !== undefined && !list(value.tags, 12)) throw new Error("tags 应为最多 12 个文本标签。");
  if (value.collection) {
    const item = value.collection;
    if (!["rce", "other"].includes(item.group) || !/^CVE-\d{4}-\d{4,}$/.test(item.cve || "") || !/^\d{4}-\d{2}-\d{2}$/.test(item.published || "") || !/^\d{4}-\d{2}-\d{2}$/.test(item.verifiedAt || "") || !text(item.product, 200) || !text(item.impact, 250)) throw new Error("漏洞库分类、日期或产品信息无效。");
    if (item.published > item.verifiedAt) throw new Error("公开日期不能晚于核验日期。");
    if (typeof item.requiresAuthentication !== "string" || typeof item.rootClaim !== "boolean") throw new Error("请注明认证前提与官方 root 权限声明。");
  }
  if (!["critical", "high", "medium", "low", "info", "unrated"].includes(value.severity)) throw new Error("severity 无效。");
  if (!["cve", "configuration", "inventory"].includes(value.category)) throw new Error("category 应为 cve、configuration 或 inventory。");
  if (!list(value.platforms, 3) || !value.platforms.length || value.platforms.some(item => !["linux", "windows", "any"].includes(item))) throw new Error("platforms 应包含 linux、windows 或 any。");
  if (!list(value.flow) || !value.flow.length || !list(value.limitations) || !list(value.sources) || value.sources.some(url => !/^https:\/\/[^\s]+$/.test(url))) throw new Error("flow、limitations 或 sources 无效。");
  const phaseCount = value.driver === "tcp-banner" ? 3 : 4;
  if (value.flow.length !== phaseCount) throw new Error(`该驱动需要 ${phaseCount} 个流程说明，与实际执行阶段对应。`);
  const remediation = value.remediation;
  if (!remediation || !text(remediation.summary) || !list(remediation.risks) || !text(remediation.verification)) throw new Error("请提供修复说明、影响及复测方法。");
  for (const platform of ["linux", "windows"]) {
    if (!Array.isArray(remediation[platform]) || remediation[platform].length > 15) throw new Error(`缺少 ${platform} 修复步骤。`);
    for (const step of remediation[platform]) {
      if (!step || !text(step.title, 150) || !text(step.detail) || (step.command !== undefined && !text(step.command, 12000))) throw new Error("修复步骤须包含 title、detail，可选 command。命令只展示，不执行。");
    }
  }
  const options = value.options || {};
  const optionKeys = value.driver === "http-response" ? ["path", "pathInput", "method", "rules"] : value.driver === "tcp-banner" ? ["service", "prefix"] : value.driver === "tls-certificate" ? ["warningDays"] : value.driver === "advisory-assessment" ? ["product", "affected", "fixed", "prerequisites", "ranges", "rangesComplete", "discovery"] : [];
  if (options.discovery !== undefined && !PROFILES.includes(options.discovery)) throw new Error("自动采集器必须使用受支持的内置产品配置。");
  if (Object.keys(options).some(key => !optionKeys.includes(key))) throw new Error("检测选项含不支持字段。");
  if (value.driver === "http-response") {
    if (!text(options.path, 512) || !options.path.startsWith("/") || options.path.startsWith("//") || /[\x00-\x20\x7f#]/.test(options.path)) throw new Error("HTTP path 应为相对本站的路径，不含空白或片段。");
    if (options.pathInput !== undefined && (!text(options.pathInput, 40) || !value.inputs?.some(field => field.id === options.pathInput && field.type === "text"))) throw new Error("pathInput 必须指向已声明的 text 输入字段。");
    if (!["HEAD", "GET"].includes(options.method)) throw new Error("仅允许 HEAD 或 GET 请求。");
    if (!Array.isArray(options.rules) || !options.rules.length || options.rules.length > 10) throw new Error("请提供 1–10 条 HTTP 检测规则。");
    for (const rule of options.rules) {
      if (!rule || !text(rule.title, 150) || !["header", "body", "status"].includes(rule.source) || !["missing", "contains", "equals"].includes(rule.operator)) throw new Error("HTTP 规则无效。");
      if (rule.source === "header" && !/^[a-z0-9-]{1,80}$/.test(rule.name || "")) throw new Error("header name 应为小写 HTTP 头名称。");
      if (rule.operator !== "missing" && !text(rule.value, 500)) throw new Error("匹配规则缺少字符串 value。");
      if (rule.httpsOnly !== undefined && typeof rule.httpsOnly !== "boolean") throw new Error("httpsOnly 应为布尔值。");
      if (rule.source === "body" && options.method !== "GET") throw new Error("正文检测需要 GET 请求。");
    }
  }
  if (value.driver === "tcp-banner" && (options.service !== "ssh" || !text(options.prefix, 100))) throw new Error("TCP banner 驱动当前仅支持 SSH 服务。");
  if (value.driver === "tls-certificate" && (!Number.isInteger(options.warningDays) || options.warningDays < 0 || options.warningDays > 365)) throw new Error("warningDays 应为 0–365。");
  if (value.driver === "advisory-assessment") {
    if (!text(options.product, 200) || !text(options.affected, 12000) || !text(options.fixed, 12000) || !list(options.prerequisites)) throw new Error("公告核验方案需要产品、受影响范围、修复说明及前提。");
    if (options.rangesComplete !== undefined && typeof options.rangesComplete !== "boolean") throw new Error("rangesComplete 应为布尔值。");
    if (options.ranges !== undefined && (!Array.isArray(options.ranges) || options.ranges.length > 30 || options.ranges.some(range => !range || !range.from || !parseVersion(range.from) || (!range.fixed && !range.through) || range.fixed && !parseVersion(range.fixed) || range.through && !parseVersion(range.through)))) throw new Error("数字版本区间格式无效。");
    for (const id of ["installed", "productVersion"]) if (!value.inputs?.some(field => field.id === id)) throw new Error(`公告核验方案缺少 ${id} 输入字段。`);
  }
  // Round-trip strips prototypes and retains a data-only recipe.
  return JSON.parse(JSON.stringify(value));
}

function template() {
  return {
    schemaVersion: 1, id: "custom-http-check", name: "自定义 HTTP 响应检查", version: "1.0.0", severity: "low", category: "configuration",
    description: "示例：检查首页是否缺少 X-Content-Type-Options。请修改方案名称、规则、修复方法后导入。",
    driver: "http-response", platforms: ["any"], flow: ["连接指定 Web 端口", "发送 HEAD /，不跟随重定向", "检查响应头规则", "保留检测证据"],
    inputs: [{ id: "checkPath", label: "检测路径", type: "text", required: true, default: "/", maxLength: 512, help: "只填写当前目标内的路径，例如 / 或 /health，不填写完整 URL、凭据或敏感查询参数。" }],
    limitations: ["响应可能来自代理或 CDN；缺少响应头是配置建议，不等于已确认 CVE。"], sources: ["https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Content-Type-Options"],
    options: { path: "/", pathInput: "checkPath", method: "HEAD", rules: [{ title: "缺少 X-Content-Type-Options", source: "header", name: "x-content-type-options", operator: "missing" }] },
    remediation: { summary: "在实际提供响应的 Web 服务配置 nosniff，并检查业务兼容性。", risks: ["先检查服务类型并备份配置。"],
      linux: [{ title: "修改 Web 服务配置", detail: "Nginx 可配置以下响应头，先执行 nginx -t 校验，通过后按部署方式重载。", command: "add_header X-Content-Type-Options nosniff always;" }],
      windows: [{ title: "修改响应头", detail: "IIS 管理器中选择站点 → HTTP 响应标头，添加 X-Content-Type-Options: nosniff。" }],
      verification: "重新运行本方案，检查目标路径响应头。" },
  };
}

class Catalog {
  constructor({ builtinDir = path.join(__dirname, "schemes"), customDir = path.join(__dirname, "data", "schemes") } = {}) { this.builtinDir = builtinDir; this.customDir = customDir; this.items = new Map(); this.errors = []; }
  async load() {
    this.items.clear(); this.errors = [];
    for (const [dir, builtin] of [[this.builtinDir, true], [this.customDir, false]]) {
      const names = (await fs.readdir(dir).catch(error => { if (error.code === "ENOENT") return []; throw error; })).filter(name => /^[a-z0-9-]+\.json$/.test(name)).sort();
      if (names.length > 100) throw new Error("方案目录最多支持 100 个 JSON 文件。");
      for (const name of names) {
        try {
          const file = await fs.readFile(path.join(dir, name));
          if (file.length > 65536) throw new Error("文件超过 64 KiB。");
          const scheme = validateScheme(JSON.parse(file));
          if (this.items.has(scheme.id)) throw new Error("重复 id，不允许覆盖现有方案。");
          this.items.set(scheme.id, { ...scheme, builtin });
        } catch (error) { this.errors.push(`${name}: ${error.message}`); }
      }
    }
    return this.list();
  }
  list() { return [...this.items.values()].map(value => JSON.parse(JSON.stringify(value))); }
  get(id) { const item = this.items.get(id); if (!item) throw new Error(`未找到方案：${id}`); return JSON.parse(JSON.stringify(item)); }
  async import(value) {
    const scheme = validateScheme(value);
    if (this.items.has(scheme.id)) throw new Error("id 已存在，请为新方案使用不同 id。");
    if (this.items.size >= 100) throw new Error("最多支持 100 个方案。");
    await fs.mkdir(this.customDir, { recursive: true });
    await fs.writeFile(path.join(this.customDir, `${scheme.id}.json`), JSON.stringify(scheme, null, 2), { flag: "wx", mode: 0o600 });
    this.items.set(scheme.id, { ...scheme, builtin: false });
    return this.get(scheme.id);
  }
}

module.exports = { Catalog, validateScheme, template, DRIVERS };
