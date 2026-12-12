---
description: "Open immutable Session data or an owned writer over the mounted persistence provider."
kind: "package-reference"
---

# @deepseek-ai/dsh-session-data-persisted

English | [中文](README.zh.md)

## Summary

This provider supplies `ctx.sessionData` over the [Session persistence service](../session-persistence/README.md). Mount it beside the existing Session store and a persistence backend. It does not replace JSONL, alter the Session format version, create an Agent or publish a Session. The [data API](../../core/session-data/README.md) owns read and evaluation semantics.

## Use this package

```yaml
- name: '@deepseek-ai/dsh-session-data-persisted'
```

`create(header, options?)` validates the complete header, initial events and inherited cut before opening a persistence writer. Without a persistence service it creates memory-only data. `open(id, { mode: 'read', signal? })` opens a read handle, captures and validates its events, closes the handle and returns a snapshot. Interrupted-turn closers exist only in that snapshot; `persistedEventCount` excludes them. Readers take no persistent write ownership and do not modify source bytes. An absent persistence service or Session rejects with `SessionPersistenceNotFoundError`.

`open(id, { mode: 'write', signal? })` owns a write handle and buffers validated interrupted-turn closers. Construct the unchanged nominal class with `Session.fromData(data, { mode: 'restore' })`, flush data before store entry, then let the backend route live Session events. Data flush appends only its unwritten prefix and awaits the handle durability barrier; do not flush that same prefix after live routing begins. Await the final Session checkpoint and `data.close()` during teardown. Close is idempotent and does not invalidate existing read views. A validation failure rejects with `SessionDataCorruptError` and code `SESSION_DATA_CORRUPT`; failed-open cleanup errors are reported together, never hidden.

## Model Experience

### Reopened history

#### What the model sees

No request is made by opening data. Session consumers derive history from stored events and the existing deterministic interrupted-turn recovery events.

#### Token effect

Zero direct tokens; later resumed requests retain the recorded history.

#### KV Cache effect

The provider preserves event ordering and does not rewrite earlier model content. Read-only inspection does not change the stored prefix.

## Known Limitations and Deferred Work

- All captured events stay in memory. View retention and conversation folding belong to their UI owners.
- Agent construction is a separate lifecycle operation; mounting this provider alone does not migrate existing Agent callers.
- Writable data must be closed by its lifecycle owner, and publication must follow the pre-entry flush ordering.
