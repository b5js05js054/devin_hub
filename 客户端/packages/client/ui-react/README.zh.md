---
description: "现有 Web 平台与 Loader 插件共享同一 React 18、React DOM 及 TanStack Virtual 引用身份。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-react

[English](README.md) | 中文

## 概述

本包拥有 Web 外壳注入的五个 React 平台模块引用。其客户端插件将完全相同的引用注册为 `ctx.uiReact`；动态消费者与现有静态 UI 库使用同一 React 18 安装。插件是普通的即时预取 Loader 条目，而非另一套渲染器或第二份 React 运行时。

## 使用本包

Web 组合将此客户端条目与 Client Modules 一起加载。静态 `modules` 入口向外壳现有模块表提供 `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client` 及 `@tanstack/react-virtual`。客户端 bundle 继续导入官方库 id；共享构建预设将这些请求保留为外部导入。业务插件不导入本 owner。

客户端插件要求 `modules`，从模块表解析各个平台 id，并暴露一个页面拥有的 `uiReact` 服务。dispose（资源释放）撤销服务，但不销毁外壳的 React 引用。重新启用或替换条目仍注册相同引用，因此活动渲染器与后来加载的插件不会分离调度器身份。

## 模型体验

无；本浏览器基础设施不增加工具、提示词或模型 token。

#### KV Cache 影响

无；本包不构造模型请求。

## 已知限制与后续工作

这是保留现有静态 React 18 平台兼容性的共享 provider。它不实现上游可替换动态 `provides` 迁移，不升级 React，也不迁移静态 UI 库。替换 React 本身要求外壳统一构建并重新加载页面；替换本 Loader 条目并不替换 React。
