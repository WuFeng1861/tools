# 48 个漏洞方案索引

核验截止：2026-11-13。按 2026-11-13 前可核验厂商/CNA 公开资料优先选取近期服务器漏洞，共 10 个远程代码执行类、20 个其他漏洞；当前选集公开日期为 2026-10-28 至 2026-11-11。不是全球按日期排序的穷尽最新列表。

近期 30 项（10 RCE + 20 其他），另加 2020–2025 年每年 3 项，共 48 个 CVE 和 3 个通用检查。不是年度漏洞全集。

47 项先自动采集公开信息再进行公告适用性核验，无法获取的字段再补充；OpenSSH 长密码方案保留显式确认的随机认证测试。能自动识别产品不等于能远程确认隐藏的服务端依赖、配置和回移补丁。没有添加 RCE、root、DoS 或文件写入利用载荷。

| 公开日期 | CVE | 产品 | 分类 | 主要问题 | 官方来源 |
| --- | --- | --- | --- | --- | --- |
| 2026-11-11 | CVE-2026-119618 | Apache HTTP Server mod_http2 | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2026-11-11 | CVE-2026-12062 | ManageEngine ADAudit Plus | 其他漏洞 | SQL 注入 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-12062) |
| 2026-11-11 | CVE-2026-126612 | hMailServer Windows installer | 其他漏洞 | 本地权限 / 安装安全 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-126612) |
| 2026-11-11 | CVE-2026-126615 | hMailServer | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-126615) |
| 2026-11-11 | CVE-2026-96414 | Octopus Server | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-96414) |
| 2026-11-10 | CVE-2026-109455 | SharePoint Server Subscription Edition | 其他漏洞 | 信息泄露 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-109455) |
| 2026-11-10 | CVE-2026-109464 | SharePoint Server Subscription Edition | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-109464) |
| 2026-11-10 | CVE-2026-109467 | Azure DevOps Server 2025 | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-109467) |
| 2026-11-10 | CVE-2026-116934 | SQL Server 2017 / 2019 / 2022 / 2025 | 其他漏洞 | 数据库权限提升 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-116934) |
| 2026-11-10 | CVE-2026-116935 | SQL Server 2017 / 2019 / 2022 / 2025 | 其他漏洞 | 信息泄露 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-116935) |
| 2026-11-10 | CVE-2026-118149 | Exchange Server Subscription Edition RTM | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-118149) |
| 2026-11-10 | CVE-2026-118153 | Exchange Server Subscription Edition RTM | 其他漏洞 | 拒绝服务 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-118153) |
| 2026-11-10 | CVE-2026-118207 | Exchange Server Subscription Edition RTM | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-118207) |
| 2026-11-10 | CVE-2026-126187 | React Server Components transport packages | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-126187) |
| 2026-11-10 | CVE-2026-67375 | SQL Server 2025 GDR | 其他漏洞 | 数据库权限提升 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-67375) |
| 2026-11-06 | CVE-2026-19868 | SonicOS Gen7 and Gen8 | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-19868) |
| 2026-11-05 | CVE-2026-116779 | FreeSWITCH | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-116779) |
| 2026-11-05 | CVE-2026-123158 | OpenSSH | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-123158) |
| 2026-11-05 | CVE-2026-73095 | Apache Juneau | 其他漏洞 | 拒绝服务 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-73095) |
| 2026-11-04 | CVE-2026-102895 | GPUStack | 其他漏洞 | 信息泄露 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-102895) |
| 2026-11-04 | CVE-2026-76506 | Cisco UCS Central Software | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/cisco-sa-cucs-rce-LzHSFRDQ) |
| 2026-11-02 | CVE-2026-111560 | Multiple Barracuda appliances | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-111560) |
| 2026-11-02 | CVE-2026-116606 | Barracuda Email Security Gateway | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-116606) |
| 2026-10-30 | CVE-2026-116366 | ClickHouse Server | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://clickhouse.com/docs/resources/changelogs/security-changelog) |
| 2026-10-28 | CVE-2026-110952 | Apache Kafka broker | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-110952) |
| 2026-10-28 | CVE-2026-110985 | Apache Kafka broker | 其他漏洞 | 认证 / 授权绕过 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-110985) |
| 2026-10-28 | CVE-2026-111108 | Apache Kafka broker | 其他漏洞 | 拒绝服务 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-111108) |
| 2026-10-28 | CVE-2026-112375 | Apache Kafka | 其他漏洞 | 路径 / 文件安全 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-112375) |
| 2026-10-28 | CVE-2026-115644 | Kafka Connect | 其他漏洞 | 路径 / 文件安全 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-115644) |
| 2026-10-28 | CVE-2026-76418 | Cisco Secure Firewall ASA and FTD | 其他漏洞 | 拒绝服务 | [CNA / 厂商](https://www.cve.org/CVERecord?id=CVE-2026-76418) |
| 2020-02-24 | CVE-2020-1938 | Apache Tomcat | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://tomcat.apache.org/security-9.html) |
| 2020-05-20 | CVE-2020-9484 | Apache Tomcat | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://tomcat.apache.org/security-10.html) |
| 2020-08-07 | CVE-2020-9490 | Apache HTTP Server | 其他漏洞 | 拒绝服务 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2021-10-05 | CVE-2021-41773 | Apache HTTP Server | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2021-10-07 | CVE-2021-42013 | Apache HTTP Server | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2021-07-12 | CVE-2021-30640 | Apache Tomcat | 其他漏洞 | 认证与授权 | [CNA / 厂商](https://lists.apache.org/thread/r59f9ef03929d32120f91f4ea7e6e79edd5688d75d0a9b65fd26d1fe8@%3Cannounce.tomcat.apache.org%3E) |
| 2022-03-14 | CVE-2022-22720 | Apache HTTP Server | 其他漏洞 | 请求走私 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2022-03-14 | CVE-2022-23943 | Apache HTTP Server mod_sed | 其他漏洞 | 内存安全 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2022-11-01 | CVE-2022-42252 | Apache Tomcat | 其他漏洞 | 请求走私 | [CNA / 厂商](https://lists.apache.org/thread/3vbcblrydh9dvso6qp16ord9391r3cc0) |
| 2023-03-07 | CVE-2023-25690 | Apache HTTP Server mod_proxy/mod_rewrite | 其他漏洞 | 请求走私 | [CNA / 厂商](https://httpd.apache.org/security/vulnerabilities_24.html) |
| 2023-11-28 | CVE-2023-46589 | Apache Tomcat | 其他漏洞 | 请求走私 | [CNA / 厂商](https://lists.apache.org/thread/0rqq6ktozqc42ro8hhxdmmdjm1k1tpxr) |
| 2023-08-25 | CVE-2023-41080 | Apache Tomcat ROOT web application | 其他漏洞 | 认证与授权 | [CNA / 厂商](https://tomcat.apache.org/security-11.html) |
| 2024-07-01 | CVE-2024-6387 | OpenSSH sshd | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://www.openssh.com/txt/release-9.8) |
| 2024-12-17 | CVE-2024-50379 | Apache Tomcat | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://tomcat.apache.org/security-11.html) |
| 2024-12-20 | CVE-2024-56337 | Apache Tomcat | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://tomcat.apache.org/security-11.html) |
| 2025-03-10 | CVE-2025-24813 | Apache Tomcat | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://lists.apache.org/thread/j5fkjv2k477os90nczf2v9l61fb0kkgq) |
| 2025-03-21 | CVE-2025-29927 | Next.js | 其他漏洞 | 认证与授权 | [CNA / 厂商](https://github.com/vercel/next.js/security/advisories/GHSA-f82v-jwr5-mffw) |
| 2025-12-03 | CVE-2025-55182 | React Server Components: react-server-dom-parcel, react-server-dom-turbopack, react-server-dom-webpack | 远程代码执行 | 远程代码执行 | [CNA / 厂商](https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components) |

每个方案的受影响范围、修复边界、条件、信息获取方法和参考来源见对应 JSON 与工具界面。固件分支、补丁编号或未核定信息不自动推定已修复；未核定严重性显示为未核定。
