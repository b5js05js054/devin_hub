---
description: "通过会话控制器恢复中断的会话，向 Host 所有者提供进度及恢复操作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-api-session-auto-resume

[English](README.md) | 中文

## 概要

通过会话控制器恢复中断的会话，向 Host 所有者提供进度及恢复操作。

<a id="use-this-package"></a>
## 使用本包

可选组合挂载 `session-auto-resume` 行。可配置 `policy`（默认 `resume`）、`unsettledPolicy`（默认 `ask`）、`settleMs`（60000）、`concurrency`（2）和 `selectionLimit`（10）。恢复策略可设为 `resume`、`ask` 或 `off`。Host 在 `session_auto_resume` 中保存候选标记和历史报告。发送续接消息前会复查最近回合，并让用户已开始的工作先执行。[会话续跑组合](../session-auto-resume/README.zh.md)

<a id="model-experience"></a>
## 模型体验

### 续接消息

#### 模型看到的内容

`user/message` 事件记录一条 `session-auto-resume` 消息，要求模型回顾进度，并在重试前确认中断调用的结果。

#### Token 影响

新回合携带保留的上下文，并加入续接消息。

#### KV 缓存影响

新增回合沿用原有的请求组装和缓存规则。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

恢复使用原工作区与模型提供方。其他 Host 持有写入权时会保留标记。如果续接消息已入队但会话写入未确认，卡片会提示消息可能尚未保存。
