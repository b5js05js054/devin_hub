---
description: "显式注册具有所属生命周期的浏览器脚本环境 provider。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-script-realm

[English](README.md) | 中文

## 概述

`scriptRealms` 服务拥有 provider 注册。创建 realm 必须显式执行：注册 provider 不分配环境。Client Modules 拥有包级 realm，仅在 Host Loader 条目要求脚本隔离时通过已注册 provider 创建一个环境。

## 使用本包

加载 registry 及 iframe provider 等实现。`register(name, factory)` 是注册插件的 effect，重复名称会拒绝。`create(name, { id, signal })` 返回就绪环境，provider 缺失或创建被取消时拒绝。创建方拥有每个返回环境的 dispose（资源释放）；移除工厂不会撤销已经交给调用方的引用。

realm 以直接引用暴露命名值，执行外部经典脚本，并异步释放所属资源。provider 必须清理未完成的创建，并在取消后拒绝未完成的执行。错误标明 realm、失败操作，以及适用时的脚本 URL。

## 模型体验

无；本 registry 不增加工具、提示词、会话记录或 token。

#### KV Cache 影响

无；本包不构造模型请求。

## 已知限制与后续工作

本 API 隔离脚本全局变量，而非操作系统进程或恶意代码。共享引用暴露后仍可被调用，因此 provider 不保证凭据隔离。安全边界需要另一种能力及显式协议；iframe provider 不属于安全边界。
