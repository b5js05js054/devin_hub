---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-01-compaction-turn-limit-retry

English | [中文](2026-12-01-compaction-turn-limit-retry.zh.md)

## Summary

A successful compaction summary can record the model and error message of the preceding attempt that reached the provider’s session turn limit.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The optional turnLimitRetry field belongs to a summary with llmStreamCall. Readers of existing sessions still obtain the same checkpoint and replay one successful call. Earlier readers of new sessions consume the recorded summary and replacement normally. Updated replay readers reproduce the rejected call before the successful one.

<a id="verification"></a>
## Verification

The compaction HTTP and LLM replay suites passed all 170 tests, including 101-reply main, fork and manual sessions and replay with and without turnLimitRetry.

<a id="dev-note"></a>
## Dev Note

None.
