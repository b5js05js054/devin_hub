---
description: "主机通用 token 鉴权"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-token

[English](README.md) | 中文

## 使用此包

此服务拥有通用启动 token、持久化浏览器 cookie 签名密钥及独立 API 操作者。密钥仍保存于原 `client-connection/browser-session` 凭据记录，保留 HTTP cookie 与配置的存活期。Connection 的兼容默认配置只挂载此提供方一次；显式外部鉴权组合将其作为独立行挂载。Desktop 私有凭据绝不会作为通用启动 token 接受。

浏览器 cookie 发布 `purpose: browser`；`/connect` API cookie 发布 `purpose: api`，同时保留 owner principal。浏览器配置消费者读取此用途，不降低 API 操作者的 RPC 权限。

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
