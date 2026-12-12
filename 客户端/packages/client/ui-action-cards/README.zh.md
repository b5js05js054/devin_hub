---
description: "在已完成回答下提供归属会话的显式操作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-action-cards

[English](README.md) | 中文

## 使用本包

Host 服务与 Agents、Session Projections 和 Remote Access 一起挂载；浏览器半侧与 Chat、Client Gateway、Slots、Locale 及会话 UI 适配器一起挂载。浏览器半侧在插件生命周期内挂载本包生成的 action-card Remote，卸载时撤下控件与命名空间。浏览器装配由 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)说明。

已提交且未中断的 Assistant 回答可以包含 `action-card` 围栏，字段为 `action`、`title`、`brief` 和 JSON `details`。每轮仅提供首个有效提案，且只能来自会话自己的日志后缀；被委派的会话不提供卡片。渲染、展开详情和读取投影均不执行操作，也不发起模型请求。

类型提供方在 `actionCards` 上注册详情校验器、支持的动作、授权要求和执行器。全局动作要求所有者身份；写动作拒绝只读会话。执行器收到日志中的提案，而非调用者提供的提案字段。同一卡片的并发操作共享一次执行。副作用、回执发布、取消和恢复由执行器负责。

浏览器通过以动作类型为键的 `action.cards.body` 渲染类型专属控件。请求待定时锁定控件；未知类型仍可关闭。正式的 `action-cards/decision` 会话事件携带完整的最新回执，它是展示状态，不是模型输入。操作被拒绝或结果未确认时显示提示，不自动重试。

## 模型体验

围栏是日志中已有的普通 Assistant 文本。本插件不增加提示词、工具、模型请求或 KV 缓存变更。各类型提供方分别负责模型可见说明与额外模型开销。

## 已知限制与延期工作

本包不提供安装或 Creator 执行器；提供专属控件前需注册类型提供方。回执本身不能证明包已安装，执行器必须从自己负责的真实操作中导出该结果。
