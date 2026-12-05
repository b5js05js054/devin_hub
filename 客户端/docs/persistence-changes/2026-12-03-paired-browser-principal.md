---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-03-paired-browser-principal

English | [中文](2026-12-03-paired-browser-principal.zh.md)

## Summary

Registers the paired-browser connection identity in PrincipalMap. Four persisted message declarations refer to that map. The device identifier is a public grant ID. The invitation and reconnect credentials stay in memory.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Current readers open older logs with the same user message discriminator. An absent principal denotes the owner. The pairing feature sends received text to the owner’s draft. Only the ordinary owner submission writes a user message, with the same fields a previous reader already accepts. Readers derive access from the live connection. There is no new persisted event or required field.

<a id="verification"></a>
## Verification

The Chromium test in apps/web/tests/paired-client/two-browsers.e2e.ts opened released-format seeded conversations. A restricted browser submitted text. The test read the JSONL store before and after that submission and observed the same user messages. The owner then submitted a message and the store gained exactly one user message with no principal field. Six focused Session, Gateway, subagent and device tests passed with 266 cases.

<a id="dev-note"></a>
## Dev Note

None.
