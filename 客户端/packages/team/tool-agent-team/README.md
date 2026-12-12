---
description: "Tools that let the model create, message, and coordinate teammates in an explicitly enabled Team tree."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-agent-team

English | [中文](README.zh.md)

## Summary

The task tools and coordination guidance are installed only while the root’s durable Team selection is enabled. Existing children observe the selection without being recreated; unloading this plugin removes its contributions without changing the saved mode or shared board. Legacy spawn, routing, identity, and task operations remain available through the compatibility package and profile.

This package gives the model tools to create formal teammates, message local experts, inspect availability, wait for progress, and coordinate on a shared task board. Its registrations shadow global tools with the same names in the enabled trees.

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

Mount this package over `@deepseek-ai/dsh-agent-team` to install the Team tools and policy on the Lead, its formal teammates and its ordinary local subagents. Each agent receives its current role and target through required runtime context. `spawn_teammate` sends the initial task unchanged.

### When to choose it

Choose it when the model should create and coordinate teammates by itself rather than a human driving subagent controls. Team controls shadow legacy global controls only in Team member scopes. Ordinary delegation tools may coexist under distinct names; enabled consumers share one route-discovery definition per member scope.

### Smallest working example

The smallest addition to an existing composition is the two-package fragment from the [agent-team README](../agent-team/README.md#smallest-working-setup): durable session storage, the team domain package, and this package. Configure teammate backends and optional child selections here:

```yaml
- id: tool-agent-team
  name: '@deepseek-ai/dsh-tool-agent-team'
  config:
    freshProvider: spawn
    forkProvider: fork
```

| Field | Default | Meaning |
|---|---|---|
| `freshProvider` | `spawn` | Provider that starts fresh teammates |
| `forkProvider` | `fork` | Provider that starts fork teammates |
| `interrupt` | `true` | Register the Lead-only interrupt tool and its guidance |
| `modelSelectionSettings` | `false` | Reuse the ordinary subagent Host preference and durable Session route allowlist |
| `agentOptions` | — | Fresh teammate LLM defaults; omitted values inherit compatible parent values |
| `agentPreset` | — | Default independent preset for fresh teammates |
| `allowedAgentPresets` | — | Non-empty allowed preset ids exposed as `agent_preset`; include the default when configured |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-agent-team) is the exhaustive source for every accepted field and its JSDoc.

Try it by asking the Lead model: "create a teammate named reviewer to check the diff, then send reviewer the change summary". The model calls the creation tool and then the messaging tool.

<a id="child-model-and-preset-selection"></a>
### Child model and preset selection

`modelSelectionSettings: true` requires the same Host settings service as [ordinary subagents](../../subagent/tool-subagent/README.md#selecting-a-child-llm). A fresh root captures its exact provider/model allowlist once; children inherit that recorded policy, and historical Sessions without it stay fixed-route. Later Host preference edits do not change an existing recorded decision. Manual-selection Sessions expose `provider`, `model`, and `reasoning_effort` plus `list_subagent_models`. Provider and model must be supplied together. Manual calls enforce the allowlist and preflight the effective route and effort before reserving a teammate name; forcing hidden selection fields while disabled also rejects. Smart routing overrides explicit and configured LLM selections for supported local fresh teammates, retaining `maxTokens`; fork and external providers retain their existing selection behavior. Optional `task_kind` and `task_complexity` must be supplied together and use the shared subagent categories and difficulty levels; invalid pairs reject before name reservation. The Lead splits independent work and labels actual work and difficulty, without a separate classification call. Catalog membership remains advisory.

Fresh teammates may use `agentOptions`, a configured `agentPreset`, or an allowed model-selected `agent_preset`. Preset references are validated before tool publication; selection cannot escape the configured allowlist. Fork teammates inherit the Lead's preset, reject explicit preset overrides, and do not apply fresh-only defaults. Model-selection policy and validation are shared with ordinary delegation through the subagent runtime, not through a second Team policy.

### What the model can do

The tools group into four capabilities:

- **Create a teammate** — `spawn_teammate` takes a name, a description, and the initial task; only the Lead can call it.
- **Send messages** — `send_message` steers a running member at its nearest step boundary, starts or resumes an inactive member.
- **See and wait** — `list_agents` returns each member’s `target` and availability; `wait_agent` waits for input in the caller’s next-step inbox; `interrupt_agent` stops a teammate's current turn (Lead only).
- **Manage the task board** — `team_task_create`, `team_task_list`, `team_task_get`, and `team_task_update` add, browse, read, and update shared tasks.

Copy the `target` from `list_agents` into `send_message` or the task tools’ `owner` parameter. A formal teammate uses its name. A continuable local expert has role `subagent`, its launch label in `description`, and a unique named path or legacy `subagent:<session id>` target. Experts appear while running, and labels can repeat. `ownerName` uses the same target. Only the Lead may interrupt formal teammates or reassign tasks. An `inactive` agent can receive a follow-up.

### What success and failure look like

`send_message` returns `{ "sent": true, "messageId": "<accepted inbox id>" }` using the domain service's actual target-inbox identity. It acknowledges acceptance, not reading, processing, task completion, or a synchronous storage flush; send failures are tool errors with no success receipt. Peer content retains its sender's `agent-message` source and is agent-authored input, not a human instruction or permission grant. `wait_agent` returns `{ timedOut: false }` when new next-step input is pending without consuming it; otherwise it waits until input arrives, the timeout expires, the call is cancelled, or its owner unloads. It does not wake another member or observe task-board changes. Repeated waits in one model tool call do not repeatedly report the same pending input. Task edits based on an outdated revision are rejected rather than overwriting newer work.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the adapter and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The adapter is built on three commitments:

- **Scoped, not global.** Every registration lives on the member Agent's own `ctx`; installation uses the member identity available when the Agent is published.
- **Declared results, compact JSON.** Every tool declares its complete result schema and renders that value as compact JSON, so the compiler checks `execute` against what the model is promised and no result spends tokens on indentation.
- **The domain owns authority.** Tools delegate to `ctx.agentTeams`, which enforces Lead authority and revision checks; the adapter adds no weaker path.

The [Agent Teams Agent Note](../../../.agents/notes/implemented/feature/2026-08-05-agent-teams.md) owns the model-facing and scoping decisions.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: config, the fixed policy text, and scoped tool registrations |

### Policy and tools

One `team:policy` section on the member scope states the shared coordination rules; the fixed text and tool registrations are declared in [`src/index.ts`](src/index.ts). Tool schemas are registered in member scopes while the tree’s durable Team selection is enabled. The inbox wait implementation is shared with ordinary subagent controls through the published `@deepseek-ai/dsh-tool-subagent-control/internal/wait-agent` module, without runtime imports of TypeScript source exports. Scoped registrations with the same names as the legacy global continuable-subagent controls shadow those globals for team members only. Shared selection helpers, the durable policy projection, and reference-counted discovery belong to the subagent runtime; ordinary and Team consumers may load in either order, and unloading either leaves discovery available until its final consumer releases it.

### Scoped registration and teardown

A globally mounted plugin installs on each tree. A preset or agent mount installs on trees whose Lead belongs to that scope, including experts with their own presets. The same rule applies to already live agents, new agents and cold continuations. Disposing an agent or unloading the plugin removes its registrations.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the domain service to the exact schemas and the decisions behind the design.

- [agent-team package](../agent-team/README.md) — the `ctx.agentTeams` domain service behind these tools.
- [Agent Teams subsystem](../../../docs/subsystems/agent-team.md) — durable Team types and service API.
- [Generated tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-agent-team) — every tool schema the model receives.
- [Agent Teams Agent Note](../../../.agents/notes/implemented/feature/2026-08-05-agent-teams.md) — model-facing, scoping, and isolation decisions.

-----

<a id="model-experience"></a>
## Model Experience

### Team policy and tools

#### What the model sees

The shared policy covers the task board, file coordination, message delivery and waiting. Required runtime context identifies the Lead, a named teammate or a local subagent with its exact target. It survives optional-context suppression and is restored after compaction. An ordinary host fork receives its own Lead identity.

#### Token effect

Fixed policy and schema cost on every Team member request; enabled model or preset selection adds only its configured fields and discovery schemas. Identity is part of the complete runtime-context snapshot. An unchanged retained snapshot adds no message; changed or removed context causes the loop to append a complete snapshot, including identity. Tool calls add compact JSON roster, task, wait, or receipt results, including the accepted inbox `messageId`. Agent-authored peer content remains in the target's history without granting human authority.

#### KV Cache effect

With the same provider/model, shared system policy, and tool schemas, a fork retains the parent request prefix and appends its task and current runtime context. Tool results and peer messages append after the reusable request prefix. Sessions recorded with identity inside the system prompt can change that prefix on their first request under this layout; actual provider cache hits remain best-effort.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe what the policy and tools cannot guarantee for a team. They are current package constraints, not a comparison with other collaboration surfaces.

- **Prompt policy is coordination, not confinement** — it cannot stop Bash or external processes from writing overlapping files.
- **No Web controls** — browser roster and task-board presentation is outside this runtime package.
- **Mode selection is root-owned** — these tools cannot enable themselves; the user or Host must select Team mode on the root.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
