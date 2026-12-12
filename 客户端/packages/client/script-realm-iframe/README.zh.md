---
description: "显式使用同源 iframe 隔离浏览器脚本全局变量并清理所属资源。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-script-realm-iframe

[English](README.md) | 中文

## 概述

本客户端插件将 `iframe` 工厂注册到 `scriptRealms`，但不立即创建 iframe。Client Modules 仅为明确请求脚本隔离的 Loader 条目使用它。普通包保留主页面环境。

## 使用本包

将 script-realm registry 及本 provider 作为普通客户端条目加载。创建时，provider 添加一个隐藏、不可聚焦的同源 iframe。`expose()` 先拒绝保留名称或已有全局变量，再安装直接引用。`execute()` 相对于所属页面解析外部经典脚本 URL，在操作结束后移除脚本元素，并报告加载或执行错误。

取消与 dispose（资源释放）会拒绝未完成的脚本操作、移除监听器及 iframe。dispose 可重复调用。Client Modules 为每个隔离包保留一个环境，包的代码块与代码替换均使用该环境，并在不再保留包时关闭。插件仍须在 realm 关闭前完成其订阅及主页面外部贡献的清理。

## 模型体验

无；本可选浏览器 provider 不增加工具、提示词或模型 token。

#### KV Cache 影响

无；本包不构造模型请求。

## 已知限制与后续工作

同源 iframe 只隔离脚本全局变量，不是恶意代码沙箱，也不是独立操作系统进程。代码可通过正常的同源浏览器 API 访问父页面。原生全局变量、DOM 构造器、计时器及视口属于 iframe；provider 不模拟主页面全局变量。浏览器决定进程分配，本 API 不保证进程独立。
