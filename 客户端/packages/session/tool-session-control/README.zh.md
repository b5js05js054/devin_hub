---
description: "可选的普通 Web 会话消息工具，返回入箱收据。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-session-control

[English](README.md) | 中文

## 概述

`session_send_message` 向另一个普通会话发送文本，也支持其他工作区。运行中的接收者在下一输入边界接收 steering；空闲接收者开启一轮，冷会话先由 Session controller 恢复。收据只确认入箱，不表示任务完成或已经回复。

## 使用本包

在提供 `tools`、`sessionController` 和 `workspaceRegistry` 的 Web 组合中挂载此可选 Host 插件。本包没有配置字段。除非允许 Agent 在其他普通会话中启动工作，否则保持禁用。

```yaml
- id: tool-session-control
  name: '@deepseek-ai/dsh-tool-session-control'
  disabled: true
```

启用后可投递到整个运行时的普通会话，不局限于调用者目录。外部 bridge 必须通过工具执行器执行权限检查；本包不扩展 bridge 白名单，也不覆盖权限。子智能体调用者可以向普通会话发送；子智能体目标仍使用已有 `send_message` 路由。

调用 `session_send_message({ session_id: "target-id", message: "Please review the result." })`，返回含 `message_id` 的 JSON 对象。发送者身份来自调用 Agent，模型不能指定。接收者看到 `Session <caller session id> sent a message: ` 前缀和原始文本。

### 失败与取消

纯空白消息返回 `INVALID_ARGS`。缺少调用 Agent 返回 `TOOL_CONTEXT_UNAVAILABLE`；自身、归档和子智能体拥有的目标分别返回 `SESSION_MESSAGE_SELF`、`SESSION_MESSAGE_ARCHIVED` 和 `SESSION_MESSAGE_SUBAGENT_OWNED`。其他 controller 错误原样传播；现有工具执行器显示错误消息，但仅 `HarnessError` 带结构化错误信息。恢复前后均检查归档状态。

入箱前取消会立即停止等待，并阻止迟到投递。已经开始的共享恢复继续由 Session controller 持有。入箱后取消不会撤回输入，仍可能返回 `ABORTED`；这不证明消息未到达。本工具不自动重试。

## 实现

[插件入口](src/index.ts) 使用已有 [Session controller](../../api/session-controller/README.zh.md) 解析器和 Agent `steer()`。消息沿用 `agent-message` 来源和运行时指定的 `senderSessionId`，不修改会话事件格式。纯调用展示器显示目标和文本，卸载贡献 fiber 会移除工具注册。

## 模型体验

### 工具定义与收据

#### 模型看到什么

描述要求："Use this tool only when the user explicitly asks you to send a message to another session." 必填参数为 `session_id` 和 `message`，不暴露发送者身份或权限覆盖。成功返回含 `message_id` 的单个 JSON 文本块，只表示接受。

#### Token 影响

可用工具定义增加请求 token。每次调用把参数和精简收据或错误追加到调用者历史。

#### KV Cache 影响

可用性变化会改变工具定义前缀。调用和收据只追加历史，不替换旧消息。

### 投递输入

#### 模型看到什么

一条 steering 用户消息包含 `Session <caller session id> sent a message: ` 和未经改写的文本。

#### Token 影响

接收者下一次获准的请求包含发送者前缀和消息文本。

#### KV Cache 影响

投递追加接收者输入，不改写此前历史。

## 已知限制与延后工作

- **无幂等或自动重试** — 保留成功收据；结果未知时不可自动重发。
- **仅文本、不等回复** — 不提供附件或完成等待。
- **恢复后常驻** — 恢复的 Agent 由 Session controller 保留，与 GUI 打开的会话一致。
- **无循环预防** — 用户明确请求的要求是模型指导，不是运行时频率或跳数限制。
