---
description: "The session-header background-job list: expandable streaming output panels, running/finished sections, and static rows for settled jobs without retained output."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-jobs

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-jobs` shows the session's background jobs in one header control. Its accessible name reports the job count; a separate live-status description is announced while jobs are running or stopping. Rows show producer kind, owning Session, lifecycle, elapsed time, progress, and terminal detail. Running, stopping, completed, cancelled, and failed remain separate registry outcomes; stopping is live, while completed, user-cancelled, and failed jobs appear in the settled section. Live jobs and settled jobs with retained output offer expandable output panels; collapsing stops the stream. Live rows lead with a ticking duration, followed by kind and status. Settled rows fold under a section heading; those without retained output, including subagents whose answers went to the model, stay static.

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

**Session information** and **Activity and recovery** in the right sidebar show jobs owned by the selected Session. Expand a row to inspect retained output. The registry belongs to the running host process. After a host restart, run the work again by explicitly requesting a new job in the conversation.

Load the plugin through the web-app manifest. The header job count appears once the Session can see at least one job.

### One row per job

The `job.list` stream `ctx.jobs` mirrors is the single roster: each `JobView` row carries lifecycle, duration, the live `progress` line or the terminal `detail`, and its retained byte count — a live job, or a settled one with retained output, is what makes a row expandable. There is no second roster to join. Each row displays its producer kind as the source and the exact owning Session id, or an explicit unowned label; the viewing Session is never substituted for an absent owner. Lifecycle text remains visible alongside progress or terminal detail, including failures, without requiring an output subscription or a stop request.

The existing conversation header is the collaboration entry point: this job list covers registered background executions, the [subagent switcher](../ui-subagent/README.md) covers child conversations, and the opt-in [Agent Teams panel](../../experimental/client-ui-agent-team/README.md) already combines roster, direct subagents, and the read-only board with task owners, blockers, readiness, and failures. The header and Session information use the same authoritative jobs roster.

Running job rows also carry a two-press stop control: the first press arms it, the confirming press within three seconds calls `ctx.jobs.kill`, and the row converges through the roster stream (`stopping`, then the settled section, whose detail carries `cancelled by the user`). The kill claims nothing in the model's notice ledger, so the owning agent still receives the standard completion notice — the model is told the user stopped its task rather than left to infer it ([reference](../../jobs/tool-jobs/README.md)). The settled section folds behind its count while live work exists and can be cleared client-side.

Owned live and settled rows call the optional `delegation.identity` Factory with the registry's exact owner Session id and job id. An absent provider adds no UI. Identity annotations do not change job state or turn an execution into a Team member; source and unknown-record presentation belong to the provider. A batch job can display several child identities without changing the one-row-per-job roster.

### The expanded panel

Expanding an observable row opens that job's output observation stream from `ctx.jobs` (installed by `dsh-api-job-controller`) into an embedded terminal panel. **Copy task label** copies the job label, including before any output arrives. **Copy current retained output** copies only the raw text currently held by the panel, including line endings and ANSI sequences; it is disabled when that text is empty. This action neither retrieves dropped output nor invokes a model tool. Retention gaps and stream interruptions remain visible above the panel, so a retained tail is not presented as the complete output. A refused clipboard write leaves the text visible for manual selection and copying. Commands and output lines wrap in full, output scrolls inside a fixed height instead of folding, and the panel draws no run-state dot of its own — the row above carries the state.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One slot entry in the header actions band (after the preset label) renders the trigger; its popover uses a body-mounted `MenuSurface` with fixed positioning so dock panels and clipping ancestors cannot cover it. The shared anchoring hook tracks scrolling, resizing, and panel-size changes. All data arrives through `ctx.jobs` — the component holds no transport state. The roster follows the mount: one `useEffect` keeps the session's `job.list` stream open while the control lives. Observation follows visibility: another `useEffect` opens the stream for the expanded row's job and closes it on collapse, unmount, or popover close.

| File | Role |
|---|---|
| [`src/client/JobListAction.tsx`](src/client/JobListAction.tsx) | The job list: sections, durations, panels |
| [`src/client/index.ts`](src/client/index.ts) | Slot registration and the dictionaries |
| [`src/client/locales.ts`](src/client/locales.ts) | The `job` namespace copy (zh source of truth) |

Background-job rows follow the [standard menu edge geometry](../../../docs/ui-radius.md#nested-hover); controls inside a filled running row retain compact corners.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`dsh-api-job-controller`](../../api/job-controller/README.md) — the `job.list` and `job.follow` streams, the `job.kill` Remote, and the `ctx.jobs` service behind the rows, the panel, and the stop control.
- [`dsh-jobs`](../../jobs/jobs/README.md) — the registry contract that owns the ring and projection semantics.
- [`dsh-client-ui-primitives`](../ui-primitives/README.md) — the `TerminalBlock` surface the panel configures.

-----

<a id="model-experience"></a>
## Model Experience

None, as this package renders host-observed state and live output for a human and touches no prompt, message, schema, stream, or tool result. The model's own view of the same work stays with [`dsh-tool-jobs`](../../jobs/tool-jobs/README.md).

#### KV Cache effect

None; the package never assembles or sends provider requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define current package constraints, not a task backlog.

- **Channel labels are not rendered** — stdout and stderr chunks concatenate into one stream; per-channel tinting is a presentation follow-up.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
