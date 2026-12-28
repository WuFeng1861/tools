# 自动采集实现与证据边界

自动采集器为固定代码，导入 JSON 仅选择受支持的采集器，无法注入任意脚本、认证头或外部 URL。所有请求使用用户指定的单个目标主机；非标准端口通过方案的可选输入覆盖。日志记录实际请求 URL、状态、失败原因、匹配位置和缓存复用情况，不保存完整页面、Cookie 或授权头。

## 可核验的协议资料

- [Apache Kafka Connect 官方 REST API](https://kafka.apache.org/41/kafka-connect/user-guide/)：GET / 返回 Connect worker 版本、commit 与 Kafka cluster ID。本实现只保留版本证据，不把 Connect 版本替代 Broker、Streams 或 Clients。
- [Octopus 官方 Home API](https://octopus.com/docs/api/home)：GET /api/ 的 Version 与 Application 字段。认证部署若不公开该信息，会返回待补充，不索取 API key。
- [ClickHouse 官方 HTTP 接口](https://clickhouse.com/docs/interfaces/http)：GET query 参数执行只读 SELECT version()。仅正常响应且带 ClickHouse 特征时提取完整版本，不尝试绕过认证。
- [Microsoft MS-TDS 规范](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-tds/)：使用 PRELOGIN 的 VERSION / ENCRYPTION 协商字段；不发送 LOGIN7、账号、密码或 SQL 查询。主 / 次 / Build 可提供线索，SubBuild 不作为完整补丁修订号证明。版本范围匹配仍需核实 GDR / CU 和完整构建。
- [OpenSSH 官方 9.8 发布说明](https://www.openssh.com/txt/release-9.8)：2024-6387 的版本与平台前提。对应采集器仅读取 SSH banner，不尝试竞态或认证。
- [GPUStack 上游应用构建代码](https://github.com/gpustack/gpustack/blob/main/gpustack/server/app.py)：公开 OpenAPI 若启用，其 info.version 由应用版本提供。本工具只接受 title 明确为 GPUStack 的 OpenAPI 文档；关闭或要求认证时回退，不将通用 FastAPI 版本当作产品版本。

## 公开响应的启发式提取

Apache Server、Tomcat 明确版本标签、OWA 头 / 资源路径、SharePoint 响应头、ADAudit Build 标签、SMTP 与 SIP 产品标识均是服务自报信息，可能隐藏、经代理改写或保留旧号。规则只在明确产品上下文中提取数字，证据保留来源；不能远程证明发行版回移补丁或全部配置前提。

React RSC / Next.js / Juneau 与部分设备没有可靠通用的匿名服务端版本接口。浏览器资源、chunk hash、通用 JSON 中的 version 或另一个组件的版本不作为实际受影响依赖的证明。它们会先尝试有限公开线索，再引导用户通过本地只读命令 / 版本页补充。

每个 HTTP 请求头限制 16 KiB，正文限制 64 KiB，不解压、不跳转、不发送凭据，HTTPS 保持证书校验；每次采集请求最多等待 min(用户超时, 5 秒)。原生版本协议限制 8 KiB。取消会销毁当前连接并跳过后续方案。单任务复用采集证据；新任务与复测重新采集。

只会针对公开版本给出“可能受影响”或“未落入本次收录范围”的限定结论；未识别、被拦截、端口不可达、证书错误不算安全。自动和人工版本冲突时显示需核对。报告保留 reportedInputs、effectiveInputs、versionSource、automatic、exploitTested=false、remoteRootVerified=false。
