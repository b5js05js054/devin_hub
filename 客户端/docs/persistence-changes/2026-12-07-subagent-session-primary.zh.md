---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-07-subagent-session-primary

[English](2026-12-07-subagent-session-primary.md) | 中文

## 概述

智能路由记录主 Session 主力继承，同时保留历史精确主力路由。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-subagent-session-primary
baseline: false
changes:
  - root: "event:subagent/model-selection-policy"
    previous: "2026-12-05-subagent-smart-routing"
    after: "970f15965401c5b6f0a439b0e06051729f050054a62473165283f215ef987376"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

primaryModel 联合增加 session 字面量；历史提供方／模型对象仍保持静态含义并受已记录允许列表授权。新读取器校验和恢复两个分支。旧读取器要求两个角色均有非空提供方／模型字段，因而在子级派发前拒绝 session；未执行旧版本二进制。已有子级恢复已记录提供方／模型／强度，不重新解析策略。智能路由投影 stateVersion 递增，从事件重放扩展状态。Session 版本和事件判别符不变。

<a id="verification"></a>
## 验证

当前继承与历史静态智能路由的录制会话场景通过 dsh --profile headless 重放：2 项通过。新场景经无密钥 refresh 采集：仅授权 smart-light 时，主力实际使用 deepseek-official；轻量选择其最低支持强度，主力选择最高支持强度。定向设置测试覆盖新策略恢复和旧路由校验拒绝；最终包级与构建验证随交付报告。

<a id="dev-note"></a>
## 开发备注

无。
