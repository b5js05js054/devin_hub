---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-05-subagent-smart-routing

[English](2026-12-05-subagent-smart-routing.md) | 中文

## 概述

在已记录的子代理模型选择策略中新增可选的已授权主力／轻量模型映射。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-subagent-smart-routing
baseline: false
changes:
  - root: "event:subagent/model-selection-policy"
    previous: "2026-09-11-initial"
    after: "3215a06d2dd6096f593b2a01f9ed1eeb304a17f6c55b05a081521555da87d18d"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有策略事件只包含 allowedModels。新读取器将缺失的 smartRouting 映射投影为 null，并保留手工路由选择；恢复的日志和历史空 seed 不会采样当前设置。可选映射引用的两个路由已经由未改变的 allowedModels 列表授权。对未修改的存储准入和原有策略投影进行代码审阅后确认：旧读取器接受这一已知事件，保留其 JSON 数据属性，并且只读取 allowedModels。忽略自动模型角色会回到已有的授权手工路由行为；不会增加模型访问权限、改变已记录的子级请求，也不需要必需功能拒绝或尾部修复。本记录确认同版本兼容；Session 写入版本和已接受的历史 schema 保持不变。

<a id="verification"></a>
## 验证

Lead 已执行 pnpm exec vitest run packages/subagent/tool-subagent/tests/model-selection-settings.spec.ts packages/workflow/tool-workflow/tests/tool-workflow.spec.ts：2 个文件共 47 个测试通过（设置 14 项，工作流 33 项）。恢复用例覆盖已捕获的智能角色、子级继承、带 seed 的智能策略还原、旧的仅白名单策略，以及历史空 seed 不重新采样。记录前的 verify-persistence-changes --json 仅报告 data.smartRouting 为 optional-property-added，requiresCompatibilityReview 为 false。旧读取器安全性依据是对 session-persistence/src/storage-contract.ts、core/session/src/index.ts 和 subagent/src/model-selection-state.ts 的代码审阅；未执行旧读取器二进制。

<a id="dev-note"></a>
## 开发备注

无。
