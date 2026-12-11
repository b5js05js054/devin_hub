---
description: "会话续跑是默认关闭的可选插件，负责续接因 Host 重启而中断的普通会话。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-session-auto-resume

[English](README.md) | 中文

## 概要

会话续跑是默认关闭的可选插件，负责续接因 Host 重启而中断的普通会话。

<a id="use-this-package"></a>
## 使用本包

打开 **插件 → 更多 → 实验性插件**，启用 **会话续跑**。插件记录启用期间开始的回合。上次 Host 运行时间过短时，恢复卡片会先请用户选择。关闭插件即可停止记录并隐藏卡片。社区插件 `@turtle1999/session-auto-resume` 使用相同的存储域，启用本插件前须先关闭社区插件。[Host 配置](../api-session-auto-resume/README.zh.md) · [恢复卡片](../client-ui-session-auto-resume/README.zh.md)

<a id="model-experience"></a>
## 模型体验

### 重启续接

#### 模型看到的内容

中断会话会收到来源为 `session-auto-resume` 的续接消息。

#### Token 影响

新回合包含保留的上下文和一条简短的续接消息。

#### KV 缓存影响

会话沿用原有的模型提供方和请求组装规则。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

候选项限于回合未结束或被中断的普通会话，包含因释放 Agent 而取消的回合。标记落盘前若发生崩溃，可能需要手动继续。
