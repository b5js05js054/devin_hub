---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-context-menu

[English](README.md) | 中文

## 概述

按点击对象捕获快照的类型化上下文菜单。

窗口级注册表接受 session、workspace、file、directory、url、image、panel 和 tab 目标。外部插件扩展 ContextMenuTargetMap 并注册有序贡献。手势在准备元数据前复制目标，更换当前会话或 tab 不会改变已打开动作的对象。提供方可观察权限快照、异步准备，并在卸载时撤回。禁用或撤回的动作不可执行，选择仅执行一次。

共享 Menu 原语负责主题、键盘导航、子菜单、视口约束和模糊效果。UI 所有者调用注入的 useContextMenu().getTriggerProps(target)，支持右键、ContextMenu 键和 Shift+F10。undefined 目标保留浏览器原生行为。可选的触发元素 id 通过 `open(target, point, { opener })` 传给菜单，并保持发布到本次菜单关闭。

## 模型体验

- 工具可用性与提示：不变；这些仅为展示层命令。
- 模型可见状态与日志：不变；字节为临时数据，不进入 Session JSON 或布局持久化。
- Token 与 KV 缓存：不变。

## 已知限制与延期工作

动作仅出现在明确接线的 UI 所有者处。本包不拦截任意 DOM 节点，也不会自动替换全部既有菜单。

所有权与组合参见 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)。
