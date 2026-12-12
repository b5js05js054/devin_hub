---
description: "从导航菜单浏览插件或准备可审阅的 Creator 草稿。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-entry-customization

[English](README.md) | 中文

## 使用本包

浏览器插件与 Slots、Locale 和 UI Workspace 一起挂载。左侧栏、会话视图与右侧栏引导区的操作菜单由其所有者声明后，本包向这些位置贡献菜单项。插槽装配与生命周期由 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)说明。

**创建你的插件**关闭菜单，打开 Creator 会话并准备针对该区域的未发送审阅提示。已有非空文字会追加而非替换，引用节点和附件继续由普通会话草稿负责。此操作不发送草稿，也不调用模型。存在 Plugin Navigation 时，**浏览插件**打开既有列表，不改变当前会话。

插件 fiber 卸载时移除全部贡献。缺少 Plugin Navigation 只隐藏浏览操作。

## 模型体验

打开菜单或准备草稿不发起请求，也不增加工具或提示词段落。只有用户随后显式发送，才可能消耗模型 token 并改变会话 KV 缓存。

## 已知限制与延期工作

所属 profile 必须提供 Creator 预设及三个父菜单。本包只准备可审阅草稿，不生成、安装或撤销插件。
