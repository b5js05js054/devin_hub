---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-02-subagent-shared-budget

[English](2026-12-02-subagent-shared-budget.md) | 中文

## 概述

在根会话中记录用户启用的父子共享请求预算。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-02-subagent-shared-budget
baseline: false
changes:
  - root: "event:subagent/budget"
    previous: null
    after: "36047d857c0dedb8bd8bc44a89f9424ee8bf7c0999d1c663e7f97bb6870e1106"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

当前读取器可打开已有会话。根会话从必需的 subagent/budget 事件恢复请求数、token 用量、未结算请求和起始时间。旧读取器遇到该必需事件时会在执行下一次请求前拒绝打开会话。没有预算事件的已有会话延续原有行为。

<a id="verification"></a>
## 验证

18 项共享预算测试覆盖并发、写入失败与 JSONL 重开。额度 110、已用 20 的会话重开后，在调用适配器前拒绝了需要 100 个 token 的路由。登记预算事件前的读取器读取同类日志时报告 SessionFormatUnsupportedError。

<a id="dev-note"></a>
## 开发备注

无。
