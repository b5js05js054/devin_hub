---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-03-paired-browser-principal

[English](2026-12-03-paired-browser-principal.md) | 中文

## 概述

在 PrincipalMap 中登记配对浏览器的连接身份。四种持久化消息声明引用该映射。设备标识是公开的授权编号，邀请凭据和重连凭据保存在内存中。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-03-paired-browser-principal
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-25-user-prompt"
    after: "0a3c259f5e19dfb11b832cbd61ccca7d5141e9a577f4de46630328231d320767"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-user-prompt"
    after: "951ac8392f9b95fa985d0d369aad37c229eecd57a30b91b60f03a1c0dfb3a47e"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-user-prompt"
    after: "c70c31f1e51280bee97396fa6438e19ce773cfb3367a0b69af1191c3291219a7"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-user-prompt"
    after: "41861f3a3b04deb42949ea5f23117899e99dd77ba5104f352666a88175860d91"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

当前读取器按相同的用户消息判别值打开旧日志。省略 principal 表示所有者。配对文字先进入所有者的草稿。所有者通过原发送入口提交时，写入的字段与旧读取器已支持的用户消息一致。访问权限由当前连接决定。

<a id="verification"></a>
## 验证

apps/web/tests/paired-client/two-browsers.e2e.ts 使用 Chromium 打开旧格式的会话。受限浏览器提交文字前后，测试从 JSONL 存储读出的用户消息逐条相同。所有者通过界面发送后，存储新增一条省略 principal 的用户消息。六个会话、网关、子代理和配对测试文件共 266 项通过。

<a id="dev-note"></a>
## 开发备注

无。
