---
description: "Track persistent task trees and browse budgeted interval reports."
kind: "package-reference"
---

# Timeline

English | [中文](README.zh.md)

## Use

The dsh installation carries `@deepseek-ai/dsh-timeline` as an experimental optional bundle, disabled in every shipped profile. Enable Timeline for a chosen profile in Plugins; installation alone does not mount it or enable interval reports.

Its task tools keep trees across turns and restarts; the sidebar shows the complete hierarchy, weighted progress, status, descriptions, results, blockers, and revision notes. Existing Todo and Team features are not removed. Select Timeline in the right sidebar to browse trees or saved reports by reporting interval.

## Reports and costs

`reportsEnabled` defaults to `false`. When enabled, interval requests are recorded and sent to the same active Agent through its normal inbox. The Agent writes the summary with `timeline_report`; Timeline never creates a separate API client or model call. Reports therefore use the current model, normal cancellation, tool permissions, and configured shared budget. Reports can require extra model requests and additional tokens. Idle sessions do not wake merely to produce a report.

`intervalsMs` sets strictly increasing reporting periods. Saved reports remain available when scheduling is disabled. A pending request remains visible until the Agent submits it or the owning turn ends without a report; a failed or cancelled request is not presented as a completed summary.

## Persistence

Tree writes and report settlements append validated plugin records to the current Session. A projection restores complete trees and report history. Task batches validate all parents, identifiers, progress, and cycles before committing, so rejected changes leave the old tree intact. Forks inherit task trees at the cut and start their own report history.

## Model Experience

### Task tools and optional interval requests

#### What the model sees

`timeline_tree`, `timeline_tasks`, `timeline_read`, and `timeline_pull` manage the current plan. When timed reporting is enabled, a logged request names its report ID and time interval and asks the Agent to submit factual progress, uncertainties, and user actions through `timeline_report`.

#### Token effect

Planning uses ordinary conversation calls. Enabling reports adds input and may add model requests, tool calls, and output tokens, all charged to the same configured Agent budget.

#### KV Cache effect

Tools join the normal request schema. Report instructions enter the logged conversation through the inbox; there is no separate cached-prefix or repair-call mechanism.

## Known Limitations and Deferred Work

- Reports are cooperative Agent work rather than independent background summaries; a model may leave a request unfinished, which is shown explicitly.
- Each durable tree write is bounded by configured task, tree, and serialized-byte limits. Saved report retention is bounded by `maxReports`.
- Generated Remote artifacts belong to the application build; this plugin is never enabled by shipped defaults.
