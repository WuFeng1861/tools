# 检测方案格式与扩展

方案是数据文件，不是可执行插件。运行代码集中在 `drivers.js`，校验在 `catalog.js`，调度、日志和报告在 `engine.js`。修复说明与命令只渲染成文本，无远端命令执行接口。

## JSON 格式

用网页下载最新模板。必要字段：

| 字段 | 内容 |
| --- | --- |
| schemaVersion | 固定为 1 |
| id | 3–64 位小写字母、数字、连字符，首位字母，不覆盖现有方案 |
| name / version / description | 名称、方案版本、检测行为说明 |
| category | cve、configuration 或 inventory |
| severity | critical、high、medium、low、info、unrated；未核定等级不猜测厂商 CVSS |
| platforms | linux、windows、any 的非空数组 |
| driver / options | 内置检测驱动及经过校验的参数 |
| flow | 与驱动阶段数量一致的测试流程文字 |
| limitations / sources | 限制数组及 HTTPS 参考来源数组 |
| remediation | summary、risks 数组、verification，以及 linux / windows 步骤数组 |
| inputs | 可选输入字段数组；声明格式、条件必填、选项及自行获取信息的指引，不得定义凭据字段 |
| collection / tags | 可选漏洞库分类、CVE、公开及核验日期、产品、影响、认证前提和官方 root 声明；标签用于搜索 |

修复步骤为 `{ "title": "步骤标题", "detail": "具体说明与适用条件", "command": "可选命令或配置片段" }`。注明备份、权限、配置校验、服务重载和回滚方法。明确标出配置片段与 shell 命令的区别，禁止在方案中嵌入真实凭据。

每个文件最大 64 KiB，每个 HTTP 方案最多 10 条规则。导入方案后不会自动检测。

## 用户输入与流程

输入字段支持 text、textarea、select、checkbox、number，每项最多 12 个字段。字段可包含 id、label、type、required、requiredWhen、default、maxLength、help、placeholder、choices 和 acquisition。

```json
{
  "id": "productVersion",
  "label": "实际运行版本",
  "type": "text",
  "requiredWhen": { "field": "installed", "equals": "yes" },
  "maxLength": 180,
  "help": "填写对应目标的运行组件版本，不是扫描器本机版本。",
  "acquisition": {
    "linux": [{ "detail": "从实际服务的只读版本输出或依赖清单获取。" }],
    "windows": [{ "detail": "从运行服务文件属性或产品关于页面获取。" }]
  }
}
```

select 的 choices 是 `{ "value": "yes", "label": "已安装" }` 数组。requiredWhen 只能引用同一方案已定义字段；不执行表达式。acquisition 的 command 仅展示成文本。用户名及可选主机指纹可通过 targetKey 绑定既有的 username / expectedFingerprint；禁止密码、私钥或令牌输入。

任务请求在 `schemeInputs` 下按方案 id 提交字段值。后端只保留声明字段并验证类型、长度、选项和条件必填。缺失信息返回 needs_input，跳过该方案后续请求，并记入流程与日志。复测保留原始输入快照与变更字段。用户输入不是独立验证的证据，必须在结论中注明来源。

## HTTP 驱动

`driver: "http-response"`，四个流程阶段依次为连接、请求、规则判断、证据汇总。

```json
{
  "path": "/",
  "method": "HEAD",
  "rules": [
    {
      "title": "缺少 X-Content-Type-Options",
      "source": "header",
      "name": "x-content-type-options",
      "operator": "missing"
    }
  ]
}
```

path 只能是目标主机内以 `/` 开始的路径，不接受完整 URL 或 `//` 开头的跨主机形式。method 只能是 HEAD 或 GET。工具不跟随重定向、不携带 Cookie、不允许导入自定义认证头。

可通过 `options.pathInput: "checkPath"` 绑定已声明的 text 字段。该字段的实际值（或声明默认值）优先于 options.path，仍在发送请求前验证相对路径与长度，不做任意字符串插值，不允许跨主机 URL。最新下载模板演示了这一输入方式。

规则 source 为 header、status 或 body。header 名称使用小写，operator 为 missing、equals 或 contains；后两者需要字符串 value。任何适用规则命中，表示发现问题；均未命中仅表示本次规则阴性。它们不是正则表达式，也不执行代码。

header missing：头不存在时命中。status 的 value 使用字符串，例如 `"200"`。body 需要 GET，只做固定文本匹配，不保存完整页面。`httpsOnly: true` 表示该规则仅在 HTTPS 下执行。

如果没有显式 status 规则，2xx 以外响应标记无法判断，避免把错误页或重定向当作目标业务页。显式 status 规则可检查如“敏感诊断路径返回 200”等情况，但规则作者必须提供足够限定与证据，避免仅凭状态码宣称存在 CVE。所有请求仍只发送到用户指定的单个主机和端口。

## 其他内置驱动

- `tcp-banner`：当前只支持 `options: { "service": "ssh", "prefix": "SSH-2.0-" }`，三阶段，仅读取标识，不认证。
- `tls-certificate`：`options: { "warningDays": 30 }`，四阶段，检查证书日期、主机名和本机 CA 信任。非 HTTPS 目标不适用。
- `openssh-long-password`：`options: {}`，四阶段，固定 32、257、512 字节认证及汇总。必须由用户确认随机认证测试，不能通过导入方案绕过确认。流程实现及边界由专用驱动控制。
- `advisory-assessment`：四阶段，可先自动采集公开产品 / 版本信息，再读取用户补充信息、对照公告区间、核对前提与补丁声明、输出适用性结论。需要 installed 与 productVersion 输入；options 包含 product、affected、fixed、prerequisites，及可选 ranges / rangesComplete / discovery。区间为 `{ "from": "1.0.0", "fixed": "1.2.3" }`（修复边界不含）或 `{ "from": "1.0.0", "through": "1.2.2" }`（上限含）。数字比较支持固定的数字点分、OpenSSH p 后缀及 stable / lts 后缀；不猜测预发布、厂商括号版本或任意补丁编号。未完整核定的区间不以范围外版本声称安全；补丁声明单独留档。

流程标题是说明文字，不能通过增加标题改变驱动行为。未执行的阶段显示为“未执行”，连接失败不会将后续阶段标为完成。

## 增加新的协议检测

1. 核实漏洞官方公告、适用条件、检测影响和可靠判据。
2. 在 `catalog.js` 加入新 driver 及严格的 options 校验。
3. 在 `drivers.js` 实现有界连接、明确超时、AbortSignal 取消和最小必要证据。用 `context.phase(index, status, message, details)` 记录真实阶段，用 `context.log(level, message, details)` 记录日志。
4. 返回 `{ status, summary, evidence }`，status 使用 risk、clear、attention、unknown、observed、needs_input、not_applicable；不能将连接错误、缺少输入或版本匹配当作成功利用。root / SYSTEM 权限与 RCE 分别注明前提。
5. 增加方案 JSON，附 Linux / Windows 人工修复步骤、操作影响和复测方法；不支持的平台说明不适用。
6. 用本机模拟服务或隔离测试环境验证正向、阴性、超时、异常和取消；不要为扩展而添加真实凭据收集或自动修复能力。

Engine 会保存方案快照，旧报告不会因为导入其他方案而改写原始修复说明。修复后复测必须使用原报告的相同目标及连接参数，保留原报告 id 和前次结果。

## 4.0 自动采集器

公告方案可设置 `options.discovery` 为内置固定名称（完整名单在 discovery.js 的 PROFILES）。例如 `apache`、`tomcat`、`openssh`、`exchange`、`sharepoint`、`sqlserver`、`kafka-connect`、`clickhouse`、`octopus`。未设置时保留纯信息核验，导入 JSON 不能提供 JavaScript、正则、远程 URL 或自定义请求头。产品采集器与漏洞区间分离，新增同产品 CVE 可复用采集器和任务内缓存。

若需要覆盖端口 / 协议，应声明可选 number 字段 `servicePort` 和 select 字段 `serviceProtocol`（http / https），不得是条件必填。所有连接使用 target.host；端口范围严格为 1–65535。后端先尝试填补 installed / productVersion，再验证必填；其他非法字段仍在联网前阻止执行。用户明确声明 installed=no 时不探测。

返回 `resolvedInputs`（本次有效值）、`inputErrors`（采集后仍缺失的字段），证据包括 reportedInputs / effectiveInputs / versionSource / automatic。采集不能确认产品或版本时返回 needs_input，记录每个失败请求，不以不存在版本头、401、403、TLS 错误、重定向或超时作为安全依据。collectInputs 不接收凭据字段，原始输入与自动结果分开保存。

自动采集代码在 discovery.js 中，固定只读 HTTP 路径或原生协议。每任务缓存键包含主机、采集器、端口和协议；新任务 / 复测建立新缓存。新增协议需在此实现边界、取消和最小证据，在 catalog.js 校验采集器名称，并使用本地模拟服务测试真实网络交互。
