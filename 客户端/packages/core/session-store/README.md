---
description: "Session store entry preserving existing nominal class identities and publication ordering."
kind: "package-reference"
---

# @deepseek-ai/dsh-session-store

English | [中文](README.zh.md)

## Summary

This service entry exports the same `Session`, `SessionStore` and default store class as [dsh-session](../session/README.md). Mount either entry, not both. Existing consumers keep their nominal identities, constructors and event ownership. The [Session subsystem](../../../docs/subsystems/session.md) defines the lifecycle.

## Use this package

`ctx.sessions.prepare(data, { mode: 'create' | 'restore' })` constructs a Session without entering, announcing, opening storage or closing data. Flush writable data before `enter` and `announce`; the lifecycle owner must await its final persistence checkpoint before releasing it. The old id/options overload remains available. `checkSessionLog` validates data without constructing a Session or inserting a resume marker.

## Model Experience

### Session publication

#### What the model sees

No new prompt, schema or event is introduced by choosing this entry.

#### Token effect

Zero direct tokens.

#### KV Cache effect

The same Session event log and history derivation are retained.

## Known Limitations and Deferred Work

- The compatibility implementation remains in dsh-session while existing consumers migrate; this package does not define a second Session class.
- Data construction does not start an Agent; the application owns the Agent lifecycle and required provider composition.
