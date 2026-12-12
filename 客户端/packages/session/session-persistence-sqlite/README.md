---
description: "An optional event-row SQLite Session backend with preserved JSONL imports and exclusive writers."
kind: "package-reference"
---

# @deepseek-ai/dsh-session-persistence-sqlite

English | [中文](README.zh.md)

## Summary

Choose this provider explicitly instead of the default JSONL provider. It implements the existing [Session persistence service](../session-persistence/README.md), stores one event per SQL row, and imports a Session from existing JSONL on first open without changing, moving or deleting its source files. JSONL remains the shipped default.

## Use this package

Disable the JSONL provider row and mount this provider over the same root; do not mount both into the same persistence service domain.

```yaml
- name: '@deepseek-ai/dsh-session-persistence-sqlite'
  config:
    root: /absolute/session-root
    compression: none
    listConcurrency: 3
    busyTimeoutMs: 5000
```

`root` is required. `compression` selects the existing JSONL encoding, defaults to `zstd`, and must match the source root. SQLite events remain JSON text. `listConcurrency` bounds the legacy reader, defaults to 3 and must be positive. `busyTimeoutMs` bounds SQLite contention waits, defaults to 5000 and accepts 0–60000. Backends resolve their root once; later process working-directory changes do not redirect storage.

### Storage and compatibility

The database is `<root>/.sqlite/sessions.v4.sqlite`. The Session format remains V4; the independent local event-row `SCHEMA_VERSION` starts at 1 and has its own application id. It is not upstream's Segment schema 3: these databases are not mutually readable. A foreign application id, unsupported schema, missing required table or higher canonical Session generation refuses before any replacement. Existing databases, source JSONL generations and unknown files are never overwritten to recover from an error. There is no fallback from a damaged SQLite Session to an older JSONL prefix.

Each Session has one kernel-owned writer lease shared with the JSONL artifact directory. Readers of imported SQLite history coexist with that writer. First-open JSONL import briefly requires the same lease, reads through the existing JSONL read-only handle, validates the complete log, and commits header and event rows in one transaction. Cancellation before commit leaves no imported Session. `stat` and `list` observe legacy headers without importing their event bodies. SQLite imports retain the source bytes and inherited cut. Stop old JSONL writers before switching the configured provider; separate old processes do not read SQLite routing.

### SQL inspection

Open the database read-only with a SQLite client. `events` exposes `session_id`, `seq`, `type`, `time`, `data` and the complete `event` JSON; `(session_id, seq)` is the primary key. `session_events`, `session_summary`, `session_llm_calls`, `session_tool_calls`, `session_tool_results` and `session_compactions` are read views. Use Session handles for product reads so required-event and corruption checks are enforced. The database rejects event updates and deletes.

```sql
SELECT seq, type, data FROM session_events WHERE session_id = ? ORDER BY seq;
SELECT type, count(*) FROM events WHERE session_id = ? GROUP BY type;
```

### Durability and teardown

A newly created Session remains visible only to its provider until the first nonempty append or explicit flush; closing an unmaterialized creator erases its pending registration. Appends validate lossless JSON and contiguity before an atomic transaction; reads refuse unknown required event types. WAL and FULL synchronous mode retain committed event prefixes. Live Session events, explicit appends, flush and close share one handle queue. Failed live writes retain their uncommitted buffer; the warning names the Session and directs the owner to an explicit checkpoint. If rollback cannot be confirmed, the provider rejects subsequent reads and writes with that original unknown-outcome failure; stop it and inspect the database before reopening. Provider unload keeps routing and storage available through injected-consumer teardown, then awaits admitted opens, closes handles, releases kernel leases and closes the database. Back up the database with all writers stopped, including its WAL files if they remain.

## Model Experience

### Durable history

#### What the model sees

The same Session events and deterministic consumer projections as JSONL. Selecting SQLite adds no model request, prompt or tool schema.

#### Token effect

Zero direct tokens; durable event contents are unchanged by import.

#### KV Cache effect

Import preserves event order and earlier message content. Backend selection does not replace the request prefix.

## Known Limitations and Deferred Work

- Local event-row schema 1 does not open upstream Segment schema 3 or claim its ancestry sharing, cold archiving or automatic damaged-store replacement.
- Existing JSONL processes do not understand SQLite routing; stop them before changing providers. An import encountering their writer lease refuses rather than taking ownership away.
- SQL inspection is read-only; deletion, compaction and schema upgrades are not exposed by this provider.
- No performance or memory improvement is claimed without a before-and-after measurement.
