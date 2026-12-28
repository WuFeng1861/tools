"use strict";

// Offline, deterministic source build. It never scans a server or runs remediation commands.
const fs = require("node:fs");
const path = require("node:path");
const { validateScheme } = require("../catalog");
const { profileFor } = require("../discovery");
const root = path.join(__dirname, "..");
const file = path.join(root, "docs/library-2026-11-13.json");
const library = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const recent = library.records;
const historical = JSON.parse(fs.readFileSync(path.join(root, "docs/library-historical.json"), "utf8"));
const records = [...recent, ...historical.records];
const translatedGuidance = JSON.parse(fs.readFileSync(path.join(root, "docs/input-guidance-zh.json"), "utf8"));
if (recent.length !== 30 || new Set(records.map(item => item.cve)).size !== 48 || recent.filter(item => item.group === "rce").length !== 10 || recent.filter(item => item.group === "other").length !== 20) throw new Error("Library must contain 30 recent and 18 distinct historical CVEs.");
for (let year = 2020; year <= 2025; year++) if (historical.records.filter(item => item.cve.startsWith(`CVE-${year}-`)).length !== 3) throw new Error("Each historical year must contain 3 CVEs.");
const severity = {
  "CVE-2026-118153": "high", "CVE-2026-109455": "medium", "CVE-2026-116934": "high", "CVE-2026-116935": "medium", "CVE-2026-67375": "high",
  "CVE-2026-126187": "critical", "CVE-2026-119618": "critical", "CVE-2026-118207": "high", "CVE-2026-118149": "high", "CVE-2026-109467": "critical", "CVE-2026-109464": "high", "CVE-2026-116779": "critical", "CVE-2026-76506": "high", "CVE-2026-111560": "high", "CVE-2026-116366": "critical",
  "CVE-2026-116606": "critical", "CVE-2026-123158": "high", "CVE-2026-19868": "high", "CVE-2026-102895": "critical", "CVE-2026-76418": "high", "CVE-2026-73095": "high", "CVE-2026-126615": "medium", "CVE-2026-126612": "high", "CVE-2026-12062": "high", "CVE-2026-96414": "high", "CVE-2026-88779": "high", "CVE-2026-104286": "critical", "CVE-2026-56449": "low",
};
function versionGuidance(record) {
  const product = record.product;
  let detail = "由管理员在产品的版本 / 关于页面读取实际运行版本、固件分支与补丁编号；不要把安装包或另一实例的版本当作当前运行版本。", command;
  let windowsDetail = detail, windowsCommand;
  if (/React/.test(product)) { detail = "在实际服务端应用目录核对这些 RSC 包的依赖版本，确认构建产物已重新部署。仅浏览器 React 版本不足以判定。"; command = "npm ls react-server-dom-webpack react-server-dom-parcel react-server-dom-turbopack --all"; windowsDetail = detail; windowsCommand = command; }
  else if (/Apache HTTP/.test(product)) { detail = "在服务器本地读取实际 httpd 版本与加载模块；发行版回移补丁需另外核对安全包公告。独立 mod_h2 不与 httpd 版本混用。"; command = "apachectl -v\napachectl -M"; windowsDetail = detail; windowsCommand = "httpd.exe -v\nhttpd.exe -M"; }
  else if (/Tomcat/.test(product)) { detail = "在实际 Tomcat 实例中读取服务端版本及所用 JVM，核对 DefaultServlet、会话持久化与文件系统配置。"; command = "$CATALINA_HOME/bin/version.sh"; windowsDetail = detail; windowsCommand = "%CATALINA_HOME%\\bin\\version.bat"; }
  else if (/OpenSSH/.test(product)) { detail = "核对 sshd 服务端程序和发行版安全包公告；旧版本 banner 可能已经回移补丁，客户端 ssh -V 不能代替服务端核验。"; command = "sshd -V 2>&1"; windowsDetail = "在 Windows OpenSSH 实际服务程序目录读取 sshd.exe 版本；本 CVE 需另核对受影响操作系统前提。"; windowsCommand = "sshd.exe -V"; }
  else if (/Next\.js/.test(product)) { detail = "在实际部署的应用目录读取已安装的 Next.js 包版本，核对中间件授权逻辑及托管商公告。"; command = "npm ls next --all"; windowsDetail = detail; windowsCommand = command; }
  else if (/Exchange/.test(product)) { windowsDetail = "在服务器本地读取实际安装目录 ExSetup.exe 文件版本，并核对 SU 安装结果；单独 AdminDisplayVersion 不足以证明 SU 已生效。"; windowsCommand = "(Get-Item (Join-Path $env:ExchangeInstallPath 'Bin\\ExSetup.exe')).VersionInfo.FileVersion"; }
  else if (/SharePoint/.test(product)) { windowsDetail = "在 SharePoint Management Shell 获取农场版本，再核对安全更新及配置向导完成状态，不能只以文件拷贝作为修复依据。"; windowsCommand = "Get-SPFarm | Select-Object BuildVersion"; }
  else if (/Azure DevOps/.test(product)) windowsDetail = "在 Azure DevOps Server 管理控制台核对 Server 2025 的完整版本与 Patch 编号；此条目修复边界是 Patch 9，不能只填写 2025。";
  else if (/FreeSWITCH/.test(product)) { detail = "在实际 FreeSWITCH 实例的可信本地管理环境读取版本，并核对 inbound chat、SIP profile 与账号策略。命令仅供用户自行执行。"; command = "fs_cli -x version"; windowsDetail = detail; windowsCommand = "fs_cli.exe -x version"; }
  else if (/ClickHouse/.test(product)) { detail = "通过已有可信管理通道读取实际实例版本，并区分自建、Cloud / BYOC 与所在发布分支。工具不接收连接凭据。"; command = "SELECT version();"; windowsDetail = "如果在 Windows 主机的 Linux 容器或虚拟机中运行 ClickHouse，应读取对应容器 / 虚拟机内实例版本。"; }
  else if (/SQL Server/.test(product)) { detail = "在自己已有的可信数据库管理会话执行只读版本查询，记录 ProductVersion、ProductLevel 与更新分支。请区分 GDR 和 CU，不把客户端工具版本当作引擎版本。"; command = "SELECT SERVERPROPERTY('ProductVersion') AS ProductVersion,\n       SERVERPROPERTY('ProductLevel') AS ProductLevel,\n       SERVERPROPERTY('ProductUpdateLevel') AS ProductUpdateLevel;"; windowsDetail = detail; windowsCommand = command; }
  else if (/Kafka/.test(product)) { detail = /Streams|clients/.test(product) ? "读取实际应用的 kafka-streams / kafka-clients 依赖版本和运行制品清单。不能用另一台 broker 的版本替代客户端库版本。" : "从实际 broker / Connect 启动日志及发行包清单核对版本，确认相应 listener、authorizer 或 OAuth 配置。CLI --version 仅说明该 CLI 包版本。"; windowsDetail = detail; }
  else if (/hMailServer/.test(product)) windowsDetail = "在 hMailServer Administrator 关于页面及服务程序属性核对版本；安装路径方案还需检查路径上是否存在普通用户可控制的链接或目录。";
  else if (/ADAudit/.test(product)) windowsDetail = "在 ADAudit Plus 产品界面读取完整 Build 编号；本条目使用 8703 作为修复边界，不使用 Windows OS Build 替代。";
  else if (/GPUStack/.test(product)) { detail = "在目标部署的实际 Python 环境或容器内核对 GPUStack 包版本，并人工检查 force_auth_localhost 和反向代理信任配置。"; command = "python -m pip show gpustack"; windowsDetail = detail; windowsCommand = command; }
  else if (/Juneau/.test(product)) { detail = "读取实际部署制品的 Maven / Gradle 依赖清单，确认 Apache Juneau 版本与 MessagePack / REST 路径。不要只检查开发机缓存中的包。"; windowsDetail = detail; }
  else if (/Barracuda/.test(product)) { detail = "在对应 Barracuda 产品的固件与安全补丁页面记录产品型号、版本及补丁 ID，按公告表核对；多产品不能共用一个固件号。"; windowsDetail = detail; }
  else if (/Cisco|NetScaler|FortiMail|SonicOS/.test(product)) { detail = "在该设备自己的管理界面读取型号、固件分支和补丁状态，再核对公告中的功能前提。宿主操作系统版本不能替代设备固件。"; windowsDetail = detail; }
  return { linux: [{ detail, ...(command ? { command } : {}) }], windows: [{ detail: windowsDetail, ...(windowsCommand ? { command: windowsCommand } : {}) }] };
}
function definitions(record) {
  const fields = [
    { id: "installed", label: "目标是否安装 / 运行此产品", type: "select", required: true, help: `本方案仅适用于 ${record.product}，请根据该服务器的实际产品清单选择。`, choices: [{ value: "yes", label: "已安装或运行" }, { value: "no", label: "未安装，按声明标记不适用" }, { value: "unknown", label: "暂不清楚，需要继续核验" }] },
    { id: "productVersion", label: "实际运行版本 / 固件或构建号", type: "text", requiredWhen: { field: "installed", equals: "yes" }, maxLength: 180, placeholder: /ADAudit/.test(record.product) ? "例如 8702（产品 Build，不是 Windows Build）" : "填写产品的完整运行版本，不是扫描器本机版本", help: "不要填写账号凭据。数字版本可作范围核验；补丁编号、预发布版本和复杂固件版本可能仍需人工核对。", acquisition: versionGuidance(record) },
    { id: "preconditions", label: "公告中的触发前提是否成立", type: "select", default: "unknown", help: translatedGuidance[record.cve] || record.prerequisites, choices: [{ value: "unknown", label: "尚未确认" }, { value: "yes", label: "已核对，前提成立" }, { value: "no", label: "已核对，当前前提不成立" }] },
    { id: "patchState", label: "厂商安全更新状态", type: "select", default: "unknown", help: record.fixedText, choices: [{ value: "unknown", label: "尚未核对" }, { value: "not-fixed", label: "尚未安装修复" }, { value: "fixed", label: "已按公告核对并安装修复" }, { value: "backport", label: "旧版本号，但厂商确认已回移补丁" }] },
    { id: "vendorAssessment", label: "按公告人工核验结果 / 可选", type: "select", default: "unknown", help: "用于复杂版本或无法完整自动比较的分支。选择结果只是用户声明，不会被当作远程利用或修复验证。", choices: [{ value: "unknown", label: "尚未核验" }, { value: "affected", label: "公告显示可能受影响" }, { value: "not-affected", label: "公告显示不受此漏洞影响" }] },
    { id: "evidenceNote", label: "核验依据 / 可选", type: "textarea", maxLength: 2000, placeholder: "记录产品型号、公告条目、补丁编号或脱敏版本输出。不要写敏感信息。", help: "将随报告保存在本机；请自行脱敏。" },
  ];
  const profile = profileFor(record.product);
  fields.unshift({ id: "servicePort", label: "服务端口 / 可选覆盖", type: "number", maxLength: 5, help: "留空先用目标 Web 设置；未改默认 HTTPS:443 时，ClickHouse 用 HTTP:8123、Kafka Connect 用 HTTP:8083、GPUStack 用 HTTP:80、ADAudit 用 HTTP:8081。原生服务固定默认 SSH=目标 SSH 端口、SQL Server=1433、SMTP=25、SIP/TCP=5060。可在此填写实际端口。" });
  if (!["openssh", "sqlserver", "hmail", "freeswitch"].includes(profile)) fields.unshift({ id: "serviceProtocol", label: "服务协议 / 可选覆盖", type: "select", help: "留空使用上述默认规则；HTTPS 保持证书验证，不自动降级。", choices: [{ value: "http", label: "HTTP" }, { value: "https", label: "HTTPS" }] });
  if (/SQL Server/.test(record.product)) fields.splice(2, 0, { id: "servicingBranch", label: "SQL Server 服务分支 / 可选补充", type: "select", help: "TDS PRELOGIN 可获取主版本 / 次版本 / Build，末段不作为补丁修订号证明。GDR / CU 分支及完整版本需通过本地只读查询补充。不同分支的修复包和构建号不同。", choices: [{ value: "gdr", label: "GDR 分支" }, { value: "cu", label: "CU / CU+GDR 分支" }, { value: "unknown", label: "尚不清楚，需人工核对" }] });
  return fields;
}
function remediation(record) {
  const common = [
    { title: "核对产品与备份", detail: `先确认是 ${record.product} 的实际部署与公告分支。通过自己的可信管理通道备份配置和必要业务数据，记录当前版本。工具不接收凭据、不执行这些操作。` },
    { title: "按厂商发布表安装修复", detail: record.fixedText },
    { title: "重载 / 重启与业务验证", detail: /React/.test(record.product) ? "更新实际 RSC 传输包及框架依赖，重新构建和部署服务端产物，重启对应工作进程；不要只改 package.json。" : /Kafka/.test(record.product) ? "依所用 Kafka / Connect / Streams 分支制定滚动升级或应用重新部署计划，核对协议兼容、配置与实际运行组件版本。" : "按厂商维护流程完成必要的服务重启、设备切换或更新后配置步骤，确认实际运行进程已加载修复，并验证业务。" },
    { title: "回滚与异常处理", detail: "出现业务异常时，按厂商支持的备份恢复与回滚流程处理；涉及安全补丁或数据库变更时不要盲目降级。需要暂缓修复时先限制暴露面，并记录待办。" },
  ];
  return { summary: `${record.cve}：${record.fixedText}`, linux: common, windows: common.map(item => ({ ...item })), risks: ["升级、重启或设备切换可能影响业务，请先确认维护窗口、兼容性与恢复方案。", "自报版本、补丁或前提声明不是远程利用验证；只更新磁盘文件但未重启可能仍运行旧代码。"], verification: "由管理员核对实际运行版本与安全补丁。回到本方案更新输入，再点击修复后复测；工具记录前后适用性结论，不执行利用或自动修复。" };
}
for (const record of records) {
  if (record.firstPublished > library.cutoff) throw new Error("Future disclosure in library");
  const id = record.cve.toLowerCase();
  let requiresAuthentication = record.requiresAuthentication === true ? "需要认证；见具体前提，不收集用户凭据" : record.requiresAuthentication === false ? "无需认证或依部署前提，详见公告" : "所核验资料未完整明确，需按公告核对";
  if (record.cve === "CVE-2026-116779") requiresAuthentication = "通常需要 SIP profile 账号；特定默认目录配置可能免认证，需结合公告";
  const collection = { group: record.group, cohort: record.cve.startsWith("CVE-2026-") ? "recent" : "historical", year: record.cve.split("-")[1], cve: record.cve, published: record.firstPublished, verifiedAt: library.cutoff, product: record.product, vendor: record.vendor, impact: record.impactCategory, requiresAuthentication, rootClaim: record.rootClaim === true };
  let scheme;
  if (record.cve === "CVE-2026-123158") {
    scheme = JSON.parse(fs.readFileSync(path.join(root, "schemes", `${id}.json`), "utf8"));
    scheme.collection = collection; scheme.tags = ["认证绕过", "OpenSSH", "Linux", "无管理登录"];
    scheme.inputs = [{ id: "testUsername", label: "被测账号名", type: "text", required: true, targetKey: "username", maxLength: 128, help: "填写确实存在且需要检查的账号名。优先核对允许 SSH 登录的密钥专用账号，无需真实密码。", acquisition: { linux: [{ detail: "通过自己的管理通道核对账号是否存在及是否允许 SSH 登录；不复制 /etc/shadow。" }], windows: [{ detail: "此 CVE 主要涉及 Linux/musl。Windows 中的 Linux 容器或虚拟机需按其实际环境选择系统。" }] } }];
    scheme.flow[0] = "确认被测账号并进行 32 字节短密码对照";
  } else {
    const platforms = /Exchange|SharePoint|Azure DevOps|hMailServer|ADAudit/.test(record.product) ? ["windows"] : ["any"];
    scheme = { schemaVersion: 1, id, name: `${record.name} · ${record.cve}`, version: "1.0.0", severity: severity[record.cve] || "unrated", category: "cve", description: `${record.product} 的${record.impactCategory}适用性核验。根据用户输入的运行版本、配置和补丁状态对照官方公告；不执行利用，不验证取得 root。`, driver: "advisory-assessment", platforms, collection, tags: [record.impactCategory, record.vendor, "用户信息核验"], inputs: definitions(record), flow: ["引导补充产品、版本与配置来源", "对照官方公告的受影响版本范围", "核对前提条件及回移补丁声明", "记录适用性结论与人工修复步骤"], options: { product: record.product, affected: record.affectedText, fixed: record.fixedText, prerequisites: [record.prerequisites], ranges: record.ranges || [], rangesComplete: record.rangesComplete === true }, limitations: ["本方案是用户信息与官方公告的适用性核验，不向目标发送漏洞利用请求；不能据此声称获得代码执行或 root。", "输入必须来自所选服务器的实际运行组件。产品分支、补丁回移、预发布版本和设备型号可能改变适用性。", "落入数字范围只提示可能受影响；无法完整比较的分支会要求人工核验，补丁声明单独记录，不当作远程验证通过。", "核验截止 2026-11-13；此库是近期选集，不保证覆盖全球最新全部漏洞。"], sources: record.sources, remediation: remediation(record) };
  }
  if (scheme.driver === "advisory-assessment") {
    scheme.version = "2.0.0";
    scheme.options.discovery = profileFor(record.product);
    scheme.description = `${record.product} 的${record.impactCategory}检测：先通过公开响应采集产品及版本，对照公告；缺失时再引导补充，不执行远程代码或 root 利用。`;
    scheme.flow[0] = "自动采集公开产品 / 版本信息，缺失时引导补充";
    scheme.tags = [record.impactCategory, record.vendor, "先自动采集", collection.year];
    scheme.limitations[0] = "优先发送有限、只读、无凭据请求，保存 URL / 状态 / 匹配证据；无有效版本时请补充，不将不可达当作无漏洞。不包含 RCE、DoS 或读取敏感文件的利用载荷。";
  }
  validateScheme(scheme);
  fs.writeFileSync(path.join(root, "schemes", `${id}.json`), JSON.stringify(scheme, null, 2) + "\n");
}
fs.writeFileSync(file, JSON.stringify(library, null, 2) + "\n");
const index = ["# 48 个漏洞方案索引", "", `核验截止：${library.cutoff}。${library.methodology}`, "", "近期 30 项（10 RCE + 20 其他），另加 2020–2025 年每年 3 项，共 48 个 CVE 和 3 个通用检查。不是年度漏洞全集。", "", "47 项先自动采集公开信息再进行公告适用性核验，无法获取的字段再补充；OpenSSH 长密码方案保留显式确认的随机认证测试。能自动识别产品不等于能远程确认隐藏的服务端依赖、配置和回移补丁。没有添加 RCE、root、DoS 或文件写入利用载荷。", "", "| 公开日期 | CVE | 产品 | 分类 | 主要问题 | 官方来源 |", "| --- | --- | --- | --- | --- | --- |", ...records.map(record => `| ${record.firstPublished} | ${record.cve} | ${record.product.replace(/\|/g, "/")} | ${record.group === "rce" ? "远程代码执行" : "其他漏洞"} | ${record.impactCategory} | [CNA / 厂商](${record.sources[0]}) |`), "", "每个方案的受影响范围、修复边界、条件、信息获取方法和参考来源见对应 JSON 与工具界面。固件分支、补丁编号或未核定信息不自动推定已修复；未核定严重性显示为未核定。", ""];
fs.writeFileSync(path.join(root, "docs/LIBRARY.md"), index.join("\n"));
console.log(`Built ${records.length} CVE schemes (30 recent + 18 historical). Build is offline.`);
