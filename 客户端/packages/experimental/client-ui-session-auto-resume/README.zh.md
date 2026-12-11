---
description: "在 Web 和桌面客户端展示待确认的会话和重启报告。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-session-auto-resume

[English](README.md) | 中文

## 概要

在 Web 和桌面客户端展示待确认的会话和重启报告。

<a id="use-this-package"></a>
## 使用本包

当前 Host 有候选会话或报告时，卡片出现在右上角。用户可以选择要继续的会话或关闭已结算报告，点击会话标题即可打开对话。[会话续跑组合](../session-auto-resume/README.zh.md)

<a id="model-experience"></a>
## 模型体验

### 恢复决定

#### 模型看到的内容

卡片通过 `sessionAutoResume/decide` 提交用户的选择。续接消息由 Host 服务生成。

#### Token 影响

查看或关闭报告不增加模型 token。选择续接会开启下一回合。

#### KV 缓存影响

查看卡片不发起模型请求。续接沿用普通请求组装。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

卡片显示当前连接的 Host。订阅结束后会重连，提交选择后会等待 Host 发布新状态。
