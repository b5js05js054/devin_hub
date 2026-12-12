---
description: "Inspect the Team roster, shared tasks, subagent history and background jobs in the experimental Web Agent Teams panel."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-agent-team

English | [中文](README.zh.md)

## Summary

This package adds an Agent Teams action to the Web conversation header, where a user can inspect the current roster and the Lead's other subagents, inspect shared tasks and background jobs visible to the current chat, and navigate into a teammate's or subagent's conversation. It reads the Lead Session's `agentTeam` and `subagentCatalog` projections from the shared Session store, where Host projection frames keep them current without a refresh control, and keeps ordinary child-history navigation on the stable addressed-subagent path. Choose it through the published experimental Agent Teams bundle. The browser projection does not extend the stable API Proxy, store Team state, or register model-facing input.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable this package through [`@deepseek-ai/dsh-experimental-agent-team-profile`](../agent-team-profile/README.md), which supplies the Team service, tools, and Web UI together. The Web Client loader mounts the `/client` export; the root Host export is inert, and the package has no user configuration fields.

### Inspect and navigate the roster

The root conversation provides a **Team mode** switch. It persists the root-owned selection through the generated Team Remote; descendant conversations display the selection but cannot change it. The switch is disabled while a request is pending, and failures appear in the panel. Its state follows the authoritative Session projection rather than an optimistic local value. Turning Team mode off preserves the roster and existing tasks.

The panel follows local subagent ancestry to the Lead Session and shows its roster and task board from the shared Session store. A host fork starts its own board. Task and roster updates appear while the panel stays open. Opening the panel reads the cached Team projections. The panel shows a loading notice while the conversation or Session list is loading, and an unavailable notice when no Team value is present afterward.

Roster rows show durable names and phases. Provisioning and running members use the shared ongoing loader, inactive members use a person icon, and failed members use error. Live Session status supplies running activity; the shared `modelSelection` projection supplies a model when available. The current conversation carries a Current chat tag and cannot be selected. Selecting the Lead from a teammate conversation opens the Lead Session directly. Selecting an active teammate opens its ordinary continuable child address. The Host validates the parent, child, and mode when history opens; later human prompts use the same addressed-subagent conversation.

### Inspect the Lead's other subagents

Below the roster, a Subagents section lists the Lead's direct children that are not Team members, such as a one-shot expert that another delegation tool started. The section appears only when such a child exists; a teammate is never repeated there. Each row shows the child's creation label, or its Session id when it has none, with its activity: running, completed once its latest turn closed normally, inactive otherwise, or external task for an execution that has no Session. Selecting a row opens that child with the mode its catalog entry records, so a one-shot child opens as read-only history. The current conversation carries the Current chat tag, and neither it nor an external task can be selected.

These rows have no durable roster phase. Local experts share the root board. To send follow-up information to a continuable expert, use the target supplied by the Team’s `list_agents` tool.

Local nonmember child rows and owned job rows call the optional `delegation.identity` Factory with their exact parent/child or owner/job ids. Without a provider, no annotation appears. Only ids in `agentTeam.members` establish formal membership; names, `expert:` labels, titles, presets, and identity annotations never add members. Identity records and source metadata belong to the contributing provider, independently of task status.

### Inspect the task board

The **Shared tasks** section of [Session information](../../client/ui-workspace/README.md#session-information) also reads the active Team’s board. The section is available while the Agent Teams bundle is enabled.

Ready pending tasks use idle, blocked pending tasks use warning, in-progress tasks use ongoing, and completed tasks use done.

The read-only task board shows task identity, owner, blockers, readiness, and advisory write scopes. For pending and in-progress tasks, the panel shows the ID of each in-progress task whose declared scope overlaps, in the current interface language. Descriptions longer than two lines have an expand toggle. Section headings show member, subagent, and task counts; an empty board shows a short description, and a lone member with no tasks and at most one other subagent uses a single-column panel. Team agents create and update tasks through their tools; the panel provides no task mutation controls. When the projection reports a rejected persisted Team record, the panel shows that failure above the last valid roster and tasks.

When the desktop expert plugin is present, select a board under **Expert project boards** to read its current revision and tasks. The board belongs to the displayed session’s workspace. Its task numbers are local to that board. Refresh reads its event stream again and preserves the files on disk.

### Inspect background jobs

With the [jobs service](../../api/job-controller/README.md) available, the open panel shows jobs owned by the current conversation and public jobs with no owner. On a teammate's page the Team sections identify the Lead as their source, while the jobs list uses the teammate's Session. Each read-only row shows the producer kind, scope, status and any progress or terminal reason. An expert job can finish independently of a shared task or a desktop expert project-board item.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Client export mounts the generated Team Remote contribution, then registers its locale dictionaries and a conversation-header action through Cordis effects. Teardown withdraws the controls before releasing that Remote contribution. The jobs service activates a Session-scoped child slot. Its component calls `jobs.watchRows(sessionId)` while mounted and reads `rows[sessionId]` through the renderer-bound selector. Closing the panel or unloading the service releases its watch.

The panel renders outside the conversation container and stays within the viewport. Member cards use the shared elevation stroke for their outlines in resting, selected, and hover states. Hovering the trigger opens the panel after 150ms; leaving both trigger and panel closes it after a 120ms grace period. Clicking the trigger pins the panel and moves focus into it. Outside clicks and Escape dismiss the panel; Escape returns focus to the trigger only when focus was inside the panel. In a narrow header, the trigger becomes an icon and opens only on click. The component derives the Team and subagent rows from the `useSessions`, `useSessionStatus`, and `useSession` seats: the Lead identity comes from the current Session's subagent address and the shared list's ancestor rows, the Team view from `projectionsBySession[lead].values.agentTeam`, member activity from Session status with the list summary as fallback, and the model from `projectionsBySession[member].values.modelSelection.next`. The Subagents section is `projectionsBySession[lead].values.subagentCatalog` without the roster's Session ids; its rows use the same activity and model sources, and read completion from the list summary's `subagentTiming` projection value. Each roster and subagent row selects its own running state. Two injected callbacks open a roster Session and an ordinary child Session using the current and target Session ids; the child callback also carries the catalog mode. A third callback changes the root Team selection through its typed Remote. Switching conversations closes the panel and clears a navigation failure.

| File | Role |
|---|---|
| [`src/client/mount.ts`](src/client/mount.ts) | Generated Remote mounting, mode selection, navigation, locale and slot registrations |
| [`src/client/TeamAction.tsx`](src/client/TeamAction.tsx) | Projection-derived roster and task board with panel interaction state |
| [`src/client/TeamJobs.tsx`](src/client/TeamJobs.tsx) | Read-only current-conversation and public job rows |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese panel copy |
| [`src/index.ts`](src/index.ts) | Inert Host entry |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Agent Teams bundle](../agent-team-profile/README.md) — the published opt-in bundle that mounts this Client plugin.
- [Agent Teams service](../agent-team/README.md) — authoritative roster, task, and projection behavior.
- [Conversation UI](../../client/ui-conversation/README.md) — the stable header slot and addressed-subagent navigation surface.
- [Experimental packages](../README.md) — incubation status and publication policy.

-----

<a id="model-experience"></a>
## Model Experience

None, as this browser projection registers no model-facing input.

#### KV Cache effect

No direct effect; the Team tools and ordinary conversation submission own any later model-visible use.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Job availability** — the jobs service publishes the same absence of rows before the first roster frame, when the visible list is empty, and after a stream failure. The panel reports only that it has no background jobs to show.
- **No mailbox timeline** — the projection view carries roster and tasks only; peer messages are not shown.
- **Late plugin activation** — after enabling Agent Teams in an already-open conversation, reload the page to receive its Team projection.
- **Model availability** — a model appears only when the shared store has a durable selection or request for that member. Missing cold-cache values stay absent until normal Session loading or a live update supplies them.
- **Ordinary child continuation** — a human message sent after navigation uses the stable addressed-subagent prompt path, not the Team peer mailbox.
- **Direct children only** — the Subagents section lists the Lead's direct catalog children; deeper descendants appear only in the subagent switcher's tree.
- **Subagent completion** — a subagent row reports completed only when the shared Session list carries that child's timing projection; without it a finished child reads as inactive.
- **No lifecycle or workspace controls** — the panel cannot spawn, rename, delete, or interrupt teammates, and write scopes remain advisory metadata.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
