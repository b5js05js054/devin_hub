---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-01-compaction-turn-limit-retry

[English](2026-12-01-compaction-turn-limit-retry.md) | 中文

## 概述

成功的压缩摘要可以记录前一次因提供方会话轮次上限而失败的模型及错误消息。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-01-compaction-turn-limit-retry
baseline: false
changes:
  - root: "event:compaction/summary"
    previous: "2026-09-16-session-format-v4"
    after: "66cddd90d9ab4a8e9c0110279e3279116b7a8711a6bc6ee9ddfebd77e0f70eb4"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

可选的 turnLimitRetry 字段属于带有 llmStreamCall 的摘要。读取旧会话仍可得到同一检查点，并重放一次成功调用。旧读取器可正常读取新会话的摘要和替换消息。新版重放会先还原被拒的调用，再还原成功的调用。

<a id="verification"></a>
## 验证

压缩 HTTP 和 LLM 重放套件的 170 项测试通过，覆盖主代理、fork 子代理和手动入口的 101 次历史回复，以及含有和省略 turnLimitRetry 的重放。

<a id="dev-note"></a>
## 开发备注

无。
