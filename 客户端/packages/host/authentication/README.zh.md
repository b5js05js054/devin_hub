---
description: "主机凭据校验"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication

[English](README.md) | 中文

## 使用此包

凭据提供方通过 `ctx['connection.authentication']` 注册有序验证器。提供方在自身作用域创建独立 Peer；卸载作用域会撤下验证器并中止 Peer。传输消费者仍须先检查 Host 与 Origin，再调用注册器。验证异常不会记录请求头，并会拒绝访问。共享浏览器程序只从 `./types` 导入结构化注册器接口与 Peer 选项；包根入口拥有 Node Peer 实现。

验证器可以直接返回 Peer，或返回带 `purpose: browser|api` 的身份；直接 Peer 与省略用途的身份保留浏览器行为。注册器将此事实与 principal 分开发布。API 凭据保留其 RPC 权限，但不能授权浏览器首页，也不能接收仅限所有者的浏览器配置。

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
