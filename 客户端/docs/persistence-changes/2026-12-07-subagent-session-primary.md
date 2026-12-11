---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-07-subagent-session-primary

English | [中文](2026-12-07-subagent-session-primary.zh.md)

## Summary

Smart routing stores main-Session primary inheritance alongside historical exact primary routes.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The primaryModel union adds the session literal; historical provider/model objects retain static meaning and remain authorized by the recorded allowlist. New readers validate and restore both alternatives. Previous readers require non-empty provider/model fields for both roles and reject session before child dispatch; an old binary was not executed. Existing children restore persisted provider/model/effort without resolving the policy again. The smart-routing projection stateVersion increases to replay widened state from events. Session version and event discriminator remain unchanged.

<a id="verification"></a>
## Verification

Current and historical static smart-routing recorded-session scenarios replayed through dsh --profile headless: 2 passed. The new scenario was harvested through a keyless refresh: primary uses deepseek-official while only smart-light is authorized, and the lightweight uses its minimum supported effort; the primary uses its maximum supported effort. Focused settings tests exercise new-policy replay and the old route-validation rejection; final package and build verification is reported with the delivery.

<a id="dev-note"></a>
## Dev Note

None.
