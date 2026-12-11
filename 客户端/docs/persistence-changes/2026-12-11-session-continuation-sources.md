---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-11-session-continuation-sources

English | [中文](2026-12-11-session-continuation-sources.zh.md)

## Summary

Records the restart continuation and manual retry sources in the existing Session messages.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-11-session-continuation-sources
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-03-paired-browser-principal"
    after: "a2950d18492fb4a0afb58c196e8af956aeb3dcdc0d48e38123f41ac9a43c3c71"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-03-paired-browser-principal"
    after: "98e269e17eb3c67af134cba01e2719a362c032e22416be32a9ddc9b726308b50"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-03-paired-browser-principal"
    after: "d9d354db356c6b3313c35b59af7360bdb491fb5e53c7a55dd339afb3dc304c36"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-03-paired-browser-principal"
    after: "b68fcf29674c94d358b46b32b3c1f3ba1d938d8b29b50d15f4c2f39af89b277c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The added session-auto-resume and retry kinds identify the producer of user-role input. Existing records keep their meaning and format. A reader without either producer preserves the source as JSON and derives the same role and content. The retry producer uses its own source metadata to suppress duplicate requests. Neither source changes replay authority, the event name, or the Session header.

<a id="verification"></a>
## Verification

Passed V4 JSONL readback and Session restoration for the manual retry with the Session controller absent from the reader context. Passed Loader restart cases for a graceful stop, an open log after a crash, and a short-lived Host. Chromium used the shipped plugin switch and recovery card, continued once, and read the stored completion after a refresh. A previous release binary was not run.

<a id="dev-note"></a>
## Dev Note

None.
