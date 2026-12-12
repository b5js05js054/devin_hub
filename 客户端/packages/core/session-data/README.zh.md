---
description: "无需构造实时 agent 的只读与可写会话数据。"
kind: "package-library"
---

# @deepseek-ai/dsh-session-data

[English](README.md) | 中文

## 摘要

会话数据拥有不可变元数据、精确的继承前缀以及仅追加事件数组，与实时 Session 发布分离。`SessionDataService` 定义 `ctx.sessionData`；挂载[持久化数据](../../session/session-data-persisted/README.zh.md)等提供方来创建或打开存储数据。[会话子系统](../../../docs/subsystems/session.zh.md)定义事件语义。

## 使用本包

`ArraySessionData` 接管 `checkSessionLog` 返回的事件数组，不重新解释由插件拥有的事件，提供 `append`、`flush`、`close` 和一个缓存的 `readonlyView()`。将可写数据交给 `Session.fromData(data, { mode: 'create' | 'restore' })` 后，只有该 Session 可以修改它。现有 Session 类身份与旧构造入口仍然保留。只读视图不暴露 append、flush 或 close 方法。关闭可写数据后拒绝继续追加，但视图和已捕获的读取结果仍可读取。

`readEvents(from?, to?)` 在后续追加前捕获冻结的半开事件区间。`evaluateState(definition)` 以定义对象为键，对每个新事件只运行一次纯 `init` 和 `apply` 折叠。重复读取共享结果，调用方不得修改它。数组数据不拥有存储或 agent（智能体），刷新不执行 I/O。

## 模型体验

### 存储历史

#### 模型看到的内容

本包不贡献提示词或工具 schema。Session 消费方从这些未改变的事件派生模型历史。

#### Token 影响

不直接增加 token；打开数据不提交模型请求。

#### KV Cache 影响

读取或关闭数据不替换已有模型前缀。Session 消费方负责后续事件投影。

## 已知限制与后续工作

- 所有事件仍常驻内存；本 API 不宣称已测得内存或延迟提升。
- 状态定义是以对象为键的局部折叠，不是客户端投影发布的替代路径。
- 数组数据不能打开存储或创建 fork 存储；使用持久化提供方和现有 Session fork 辅助函数。
