---
description: "Read-only and writable Session data without live Agent construction."
kind: "package-library"
---

# @deepseek-ai/dsh-session-data

English | [中文](README.zh.md)

## Summary

Session data owns immutable metadata, an exact inherited prefix and the append-only event array separately from live Session publication. `SessionDataService` defines `ctx.sessionData`; mount a provider such as [persisted data](../../session/session-data-persisted/README.md) to create or open stored data. The [Session subsystem](../../../docs/subsystems/session.md) owns event semantics.

## Use this package

`ArraySessionData` takes ownership of the event array returned by `checkSessionLog`, without reinterpreting plugin-owned events, and provides `append`, `flush`, `close` and one cached `readonlyView()`. Pass writable data to `Session.fromData(data, { mode: 'create' | 'restore' })`; only that Session may mutate the data afterwards. The existing Session class identity and legacy constructors remain available. A read-only view exposes no append, flush or close method. Closing writable data rejects later appends but leaves views and captured reads readable.

`readEvents(from?, to?)` captures a frozen half-open event range before later appends. `evaluateState(definition)` runs a pure `init` and `apply` fold once per new event, keyed by the definition object. Repeated reads share the result; callers must not mutate it. Array data owns no storage or Agent and its flush performs no I/O.

## Model Experience

### Stored history

#### What the model sees

This package contributes no prompt or tool schema. A Session consumer derives model history from these unchanged events.

#### Token effect

Zero direct tokens; opening data does not submit a model request.

#### KV Cache effect

Reading or closing data does not replace an existing model prefix. Session consumers own subsequent event projection.

## Known Limitations and Deferred Work

- All events remain in memory; this API does not claim measured memory or latency improvements.
- State definitions are object-keyed local folds, not an alternative client projection publication path.
- Array data cannot open storage or create fork storage; use the persistence provider and existing Session fork helper.
