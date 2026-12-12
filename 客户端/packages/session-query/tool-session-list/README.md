---
description: "Optional read-only, paginated Workspace and ordinary Session metadata."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-session-list

English | [中文](README.zh.md)

## Summary

`list_workspace` and `list_session` discover lightweight metadata without resuming Agents or reading cold conversation logs. Workspaces can be empty; ordinary Sessions can be archived or outside all Workspaces.

## Use this package

This opt-in Host plugin has no configuration fields and is absent from default profiles. Mount it only when callers may inspect all Workspace and ordinary Session metadata in the runtime. It requires `tools`, `sessions`, `sessionQuery`, `workspaceRegistry`, and `sessionProjections`. The projection cache is optional.

```yaml
- id: tool-session-list
  name: '@deepseek-ai/dsh-tool-session-list'
```

Availability grants runtime-wide metadata access; there is no per-Agent Workspace ACL or implicit directory restriction. External bridges must apply their own executor permissions; this plugin does not extend their allowlists.

### Pagination and filtering

Both tools return JSON arrays. `limit` defaults to 20 and accepts 1–100; `offset` defaults to zero and must be a nonnegative safe integer. Filtering and ordering precede pagination. Advance the offset by the number of returned rows; an empty array ends traversal.

`list_workspace` follows registry order and includes empty Workspaces. Rows contain `workspace_id`, `title`, `path`, `created_at`, and `updated_at`.

`list_session` accepts optional `workspace_id` and `archived`. An omitted Workspace includes Sessions outside all Workspaces; a selected Workspace uses recorded member headers, not cwd matching. Archived defaults to false and matches each Session's own ID. Subagent-origin Sessions are always excluded. Rows contain `session_id`, nullable `title`, `created_at`, and `updated_at`.

Session order is descending latest human prompt time, then ascending ID. Creation time is the fallback and lower bound for `updated_at`; assistant messages, relayed Agent messages, and title changes do not advance it. All timestamps are ISO 8601.

### Metadata and failures

Live Sessions read registered `title` and `sessionListMetadata` projections. In this runtime, the Session controller owns registration of `sessionListMetadata`; without it, activity falls back to creation time. Cold Sessions use `cachedSnapshot` or the predecessor-title cache without opening logs on a miss. Missing titles are `null`, and unavailable activity uses creation time. No cache is rebuilt by listing.

Workspace-filtered listing reads `Workspace.getSessionHeaders()` without persistence I/O. Unscoped listing enumerates stored and live headers. Neither path creates or attaches Sessions, activates Agents, or changes Workspace records.

Invalid pagination or unknown `workspace_id` returns `INVALID_ARGS`. Storage/query failures fail the call; cancellation returns no partial result. These paths leave Sessions and Workspaces unchanged.

## Implementation

The [plugin entry](src/index.ts) owns tool definitions and pure call presenters. [Listing](src/list.ts) validates pagination before reading, selects header candidates, reads projected metadata, and sorts the result. The [Workspace registry](../../workspace/workspace/README.md) owns membership; [Session query](../session-query/README.md) owns corpus enumeration; the [projection cache](../../session/session-projection-cache/README.md) owns cold metadata.

## Model Experience

### Tool definitions and results

#### What the model sees

The model receives `list_workspace` and `list_session` definitions and compact JSON-array results. No separate system-prompt section is added. Missing metadata remains explicit through `null` titles and creation-time activity.

#### Token effect

Available definitions contribute request tokens. Each invocation appends arguments and the returned page. Page limits bound row count, not the lengths of titles and paths.

#### KV Cache effect

Definitions remain stable while availability is unchanged. Calls and results append history without replacing earlier messages; enabling or disabling the tools alters the schema prefix.

## Known Limitations and Deferred Work

- **Missing or stale cold metadata** — listing never reads a complete cold log to refresh it; `null` cannot distinguish untitled from unavailable title metadata.
- **Non-snapshot pagination** — concurrent changes can move entries between pages. Every candidate is read before selecting a page, so the page limit does not bound total work.
- **Synchronous sorting** — cancellation during filtering and sorting is not promptly interruptible.
- **Runtime-wide metadata** — a narrower per-Agent Workspace authorization policy must be designed before granting these tools to restricted callers.
