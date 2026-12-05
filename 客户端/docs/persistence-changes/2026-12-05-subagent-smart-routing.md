---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-05-subagent-smart-routing

English | [中文](2026-12-05-subagent-smart-routing.zh.md)

## Summary

Add an optional authorized primary/lightweight model mapping to the recorded subagent model-selection policy.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing policy events contain only allowedModels. New readers project an absent smartRouting mapping as null and retain manual route selection; restored logs and historical empty seeds do not sample current settings. The optional mapping references two routes already authorized by the unchanged allowedModels list. Code review of the unchanged storage admission and prior policy projection establishes the older-reader behavior: the reader accepts this known event, preserves its JSON data properties, and reads only allowedModels. Ignoring automatic model roles falls back to the existing authorized manual-routing behavior; it grants no new model access, changes no recorded child request, and needs no required-feature refusal or tail repair. This records same-version compatibility; the Session writer version and accepted historical schemas remain unchanged.

<a id="verification"></a>
## Verification

The Lead executed pnpm exec vitest run packages/subagent/tool-subagent/tests/model-selection-settings.spec.ts packages/workflow/tool-workflow/tests/tool-workflow.spec.ts: 2 files, 47 tests passed (14 settings and 33 workflow). The restore case covers captured smart roles, child inheritance, seeded smart-policy restoration, an old allowlist-only policy, and an historical empty seed without resampling. The pre-record verify-persistence-changes --json reported only data.smartRouting as optional-property-added with requiresCompatibilityReview: false. Older-reader safety is code-review evidence from session-persistence/src/storage-contract.ts, core/session/src/index.ts and subagent/src/model-selection-state.ts; an older reader binary was not executed.

<a id="dev-note"></a>
## Dev Note

None.
