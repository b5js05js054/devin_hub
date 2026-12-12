---
description: 经过校验的 LiveShare 帧和提供方无关的阅读者身份。
kind: package-library
---

# @deepseek-ai/dsh-experimental-liveshare-protocol

[English](README.md) | 中文

## 摘要

这个浏览器安全的库为选配的 LiveShare Host 和外部传输提供共同的提供方／租户／用户身份与 JSON 帧编解码器。它不安装服务、不建立连接，也不提供 OAuth 登录或 Relay 数据库。

## 线上行为

请求沿用上游的 `share-rpc` 信封，包含正安全整数关联 id、不透明请求体之外的已认证身份；`share-rpc-res` 响应回传同一个 id。未知或格式错误的帧会被拒绝；Host 在解码前和发送响应前对完整 UTF-8 字节数执行限制。JSON 中的有效身份不代表认证：只有可信传输才能把身份绑定到阅读者。

本地 Host 接受普通 call 和 stream-open/next/cancel 操作。不声称兼容全部上游能力、worker IPC 帧、外部 Relay 版本或阅读者资源载体。解析帧不会授予任何 read、write 或 fork 权限。

## 模型体验

本库不产生提示词、模型请求、工具或 Session（会话）事件。

### KV-cache 影响

无；帧和身份编解码器不会改变模型输入。

## 已知限制与延期工作

- OAuth 校验、TLS、签名身份断言、网络重放防护、外部 Relay 存储与部署由外部传输负责，本包未实现。
- 只实现文档说明的本地协议子集。独立部署的 Relay 使用前还需要自己的兼容与认证验收测试。
