# 加解密与进制工具箱（crypto-toolbox）

> 平台标准小工具，零第三方 npm 依赖（仅使用 Node.js 内置 `crypto` / `http` 与少量纯 JS 兼容实现）。
> 所有数据都在本机 `127.0.0.1` 进程内计算，**不会上传到任何外部服务器**。

## 功能一览

### 1. 哈希摘要与 HMAC
- **常用摘要**：MD5、SHA-1、SHA-224、SHA-256、SHA-384、SHA-512、SHA-512/224、SHA-512/256
- **SHA-3 / Keccak**：SHA3-224/256/384/512、SHAKE-128/256（可指定输出长度）、Keccak-256/512
- **国密与其他**：SM3、RIPEMD-160、BLAKE2b-512、BLAKE2s-256 等（以当前 OpenSSL 支持为准）
- **HMAC 消息认证码**：支持任意上述哈希算法，密钥支持 UTF-8 / Hex / Base64
- **输出格式**：Hex（小写/大写/空格分隔）、Base64、Base64URL、Base32、Base58
- 一键对比全部常用哈希，点击任意行即可复制

### 2. 对称加解密
| 算法族 | 密钥规格 | 支持模式 | 说明 |
|---|---|---|---|
| **AES** | 128 / 192 / 256 位 | CBC、ECB、CFB、OFB、CTR、GCM、CCM、OCB | 最通用；推荐 GCM |
| **SM4** | 128 位 | CBC、ECB、CFB、OFB、CTR、GCM、CCM | 国密标准 |
| **ChaCha20** | 256 位 | Stream、Poly1305（AEAD） | 高性能现代流密码 |
| **Camellia** | 128 / 192 / 256 位 | CBC、ECB、CFB、OFB、CTR | 日本标准 |
| **ARIA** | 128 / 192 / 256 位 | CBC、ECB、CFB、OFB、CTR、GCM | 韩国标准 |
| **3DES** | 192 位（3 密钥）/ 128 位（2 密钥） | CBC、ECB、CFB、OFB | 兼容旧系统 |
| **DES** | 64 位（8 字节） | CBC、ECB、CFB、OFB、CTR | 纯 JS 实现，仅用于兼容测试 |
| **RC4** | 可变长度 | Stream | 纯 JS 实现，仅用于兼容测试 |

- **自包含封装（CTB1，默认开启）**：自动内嵌随机 IV / 盐 / 认证标签（AuthTag），加密结果直接粘贴即可解密，不用手动抄 IV 或 Tag。
- **非封装模式**：关闭「自包含封装」可完全控制原始密文、手动填写 IV / Tag、与 Java / OpenSSL / 其他系统互通（输出中也始终给出 IV、盐、Tag 供参考）。
- **密钥派生**：自动（长度不符走 PBKDF2-SHA256）、严格原始字节、SHA-256 归一化、PBKDF2 带盐派生。
- 支持 PKCS#7 填充开关、AAD 附加认证数据（GCM/CCM 等）。

### 3. 非对称加密 / 签名验签
- **密钥生成**：RSA（1024/2048/3072/4096）、ECC（P-256 / secp256k1 / P-384 / P-521）、Ed25519，支持私钥口令加密（PKCS#8）
- **RSA 加解密**：公钥加密 / 私钥解密，支持 OAEP（SHA-1/256/384/512）与 PKCS#1 v1.5
- **签名验签**：RSA（PKCS#1 / PSS）、ECDSA、Ed25519 统一签名与公钥验签

### 4. 编码与古典密码
- Base64、Base64URL、Base32、Base58、Hex 互转（含中文与二进制字节）
- URL 编码、Unicode `\uXXXX` 转义、HTML 实体、ASCII / 字节码数组
- 摩斯电码、凯撒密码（ROT-N）、ROT13、Atbash、维吉尼亚密码、栅栏密码

### 5. 进制换算
- **2 ~ 62 任意进制互转**，基于 `BigInt` + 精确分数运算，支持超大整数（无精度丢失）、负数、小数
- 自动识别 `0x` / `0b` / `0o` 前缀，一键总览多种进制，一键交换进制
- **位运算计算器**：AND / OR / XOR / NOT / 左移 / 右移 / 循环左右移（ROL / ROR），支持 8/16/32/64 位宽
- **字符串转字节进制**（UTF-8 字节 → 二/八/十/十六进制）与 **IEEE-754 浮点数二进制/十六进制** 表示

---

## 在平台中使用

平台会自动扫描工具箱目录下的每个含 `manifest.json` 的子目录：

- Windows 工具目录：`%APPDATA%\com.tools.platform\toolbox`
- Linux 工具目录：`~/.local/share/com.tools.platform/toolbox/`

### 安装步骤
1. 把整个 `crypto-toolbox` 文件夹复制到上面的 `toolbox` 目录下。
   （当前仓库位于 `tools/example/crypto-toolbox`，也可以直接执行复制命令，见下方。）
2. 回到平台主页面点击右上角 **「刷新」**（或重启平台）。
3. 点击 **「加解密与进制工具箱」** 图标即可使用。

本工具 **无需安装任何 npm 依赖**，复制后立即可用。

PowerShell 一键复制到本机平台工具目录：

```powershell
Copy-Item -Path ".\example\crypto-toolbox" -Destination "$env:APPDATA\com.tools.platform\toolbox\crypto-toolbox" -Recurse -Force
```

---

## 本地独立运行（不开平台也能用）

```bash
cd example/crypto-toolbox
node app.js
# 默认监听 http://127.0.0.1:3942（也可通过环境变量 TOOL_PORT 指定）
```

浏览器打开 `http://127.0.0.1:3942` 即可。

## 运行测试

```bash
node test/crypto.test.js
# 或者在支持子进程的环境中：npm test（node --test test/*.test.js）
```

## 文件结构

```
crypto-toolbox/
├── manifest.json     # 平台工具元信息
├── package.json      # 零依赖声明
├── index.html        # 界面（5 大功能分页）
├── styles.css        # 样式（适配深色/浅色主题）
├── theme.js          # 与平台一致的主题切换脚本
├── front.js          # 前端交互逻辑
├── app.js            # 本机 HTTP 服务与 API 路由
├── crypto-core.js    # 哈希/对称/非对称/编码核心
├── legacy-crypto.js  # 纯 JS DES / RC4 兼容实现
├── base-convert.js   # BigInt 进制换算 / 位运算 / IEEE754
├── test/             # 自动化测试（含标准测试向量与全变体往返测试）
└── README.md
```

## 安全提示
- MD5、SHA-1、DES、3DES、RC4、ECB 模式仅用于兼容历史系统或学习验证，新系统请优先选择 **SHA-256/512、SM3、AES-GCM、ChaCha20-Poly1305**。
- 本工具不会保存你的密钥或密文历史，刷新页面后输入框中的敏感内容即被清除。
