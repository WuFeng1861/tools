# TLS 测试夹具

`localhost-key.pem` 和 `localhost-cert.pem` 是本项目专门生成的本机测试密钥及自签名证书，只用于测试 TLS 证据采集与信任失败判定，不是用户凭据，也不能用于生产部署。

证书只包含 `DNS:localhost`。用 IP 地址连接时应报告主机名不匹配；用 localhost 连接时应报告本机 CA 不信任。测试还验证采集连接不发送应用数据，HTTP 驱动不会关闭证书校验。
