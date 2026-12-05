---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-02-subagent-shared-budget

English | [中文](2026-12-02-subagent-shared-budget.zh.md)

## Summary

Records opt-in shared parent and child request budgets on the root Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Current readers accept Sessions created without shared budgets. The required subagent/budget event lets the root recover its request count, token totals, unfinished requests and start time. An older reader rejects a Session containing this unknown required event before it can run another request. Existing Sessions without the event keep their original behavior.

<a id="verification"></a>
## Verification

The 18 shared-budget tests exercise concurrency, write failure and JSONL reopen. After 20 of 110 tokens were consumed, a 100-token route was refused on reopen before it reached the adapter. The reader predating the event reported SessionFormatUnsupportedError while reading the budgeted log.

<a id="dev-note"></a>
## Dev Note

None.
