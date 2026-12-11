---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-11-session-continuation-sources

[English](2026-12-11-session-continuation-sources.md) | 中文

## 概述

在现有会话消息中记录重启续接与手动继续生成的来源。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-11-session-continuation-sources
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-03-paired-browser-principal"
    after: "a2950d18492fb4a0afb58c196e8af956aeb3dcdc0d48e38123f41ac9a43c3c71"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-03-paired-browser-principal"
    after: "98e269e17eb3c67af134cba01e2719a362c032e22416be32a9ddc9b726308b50"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-03-paired-browser-principal"
    after: "d9d354db356c6b3313c35b59af7360bdb491fb5e53c7a55dd339afb3dc304c36"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-03-paired-browser-principal"
    after: "b68fcf29674c94d358b46b32b3c1f3ba1d938d8b29b50d15f4c2f39af89b277c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新增的 session-auto-resume 与 retry 只标识用户角色输入的生产者。现有记录沿用原语义与格式。未加载这些生产者的读取器保留 JSON 来源元数据，并派生相同的角色和内容。续写生产者使用自身的来源元数据防止重复请求。事件名称、会话头与回放权限规则沿用原实现。

<a id="verification"></a>
## 验证

V4 JSONL 独立读回与 Session 恢复用例通过，读取上下文未加载会话控制器。Loader 验证了正常退出、崩溃后的开放回合和短时运行后确认。Chromium 从安装自带列表启用插件，经恢复卡片只续接一次，刷新后可读取恢复报告。未执行旧版发行二进制。

<a id="dev-note"></a>
## 开发备注

无。
