---
description: "保留现有类名义身份与发布顺序的会话存储入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-session-store

[English](README.md) | 中文

## 摘要

此服务入口导出与 [dsh-session](../session/README.zh.md) 相同的 `Session`、`SessionStore` 和默认存储类。只挂载其中一个入口，不同时挂载。现有消费方保持其名义身份、构造入口与事件所有权。[会话子系统](../../../docs/subsystems/session.zh.md)定义生命周期。

## 使用本包

`ctx.sessions.prepare(data, { mode: 'create' | 'restore' })` 构造 Session，但不进入存储、发布创建通知、打开存储或关闭数据。在 `enter` 和 `announce` 前刷新可写数据；生命周期所有方必须在释放前等待最终持久化检查点。旧 id/options 重载仍可使用。`checkSessionLog` 验证数据，不构造 Session，也不插入恢复标记。

## 模型体验

### Session 发布

#### 模型看到的内容

选择此入口不引入新提示词、schema 或事件。

#### Token 影响

不直接增加 token。

#### KV Cache 影响

保持同一份 Session 事件日志与历史派生方式。

## 已知限制与后续工作

- 现有消费方迁移期间，兼容实现仍位于 dsh-session；本包不定义第二个 Session 类。
- 数据构造不启动 agent（智能体）；应用负责 agent 生命周期与所需提供方组合。
