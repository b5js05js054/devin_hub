---
description: "Desktop 私有鉴权"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-desktop

[English](README.md) | 中文

## 使用此包

Desktop 进程通过私有启动通道提供 `readSecret()`。验证器只接受一个规范的 `dsh-desktop-session` cookie，其中携带该 32 字节 base64url 秘密。它既不持久化秘密，也不提供带 token 的登录链接。Connection 必须设为 `authentication: external`，不会隐式创建通用 token 提供方。

## 模型体验

### Host 请求准入

#### What the model sees

无；Host 鉴权改变请求准入，不改变模型消息、工具或 Session 数据。

#### Token effect

无；准入不增加模型输入 token。

#### KV Cache effect

无。

## 已知限制与后续工作

应用组合负责安装与传输接线。此包不会改变白岚中转账号或许可证。凭据仅限 Host 使用，不得进入日志、浏览器启动数据或通用设置。
