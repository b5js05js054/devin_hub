---
kind: upgrade-guide
description: "Expert summons reject unverified task bindings and unsupported permission profiles instead of dispatching with weaker restrictions."
---

# Expert summons reject unverified tasks and permissions

English | [中文](guide.zh.md)

## Change

The bundled expert orchestrator rejects ordinary expert summons when an existing profile cannot be read or parsed. Previously, a damaged profile could be ignored. A missing profile still uses the default policy. On the agentPreset provider channel, explicit `tools.allow` lists, including an empty list, now reject ordinary expert dispatch instead of degrading to deny-only restrictions. Imported Claude experts retain their existing native tool restrictions.

A write-capable summon whose task text explicitly references a `T<n>` task now requires one identifiable taskboard, ready tasks without owners, completed dependencies, and confirmed CAS claims before the expert starts. Failed checks return `ok: false` with a machine-readable `refusal`; disabling advisory auto-claim does not bypass these checks. Read-only, explicit PM planning, and unbound summons retain their existing behavior. This checks taskboard state, not the identity of whoever approved the plan.

Windows taskboards now use a standard-library file lock, like POSIX taskboards, rather than silently running unlocked. A missing lock backend or failed Windows lock acquisition rejects the command. Any nonempty `TASKBOARD_DISABLE_FLOCK` value still explicitly disables locking; remove that variable when atomic CAS is required.

## Migration

1. Repair existing global or project `expert-profiles.json` files before retrying. On an unsupported agentPreset channel, use a provider that enforces the required allow list; do not remove restrictions merely to bypass a refusal.
2. For implementation tasks, make the intended board uniquely identifiable, approve the plan, satisfy dependencies, and leave the tasks ready and unowned before summoning. Reconcile any claims reported in `refusal.claimedTaskIds` after partial failure; they are not rolled back. Mark genuinely read-only work with `readOnly: true`, not implementation work.
3. Handle a direct refusal and each failed batch item without retrying or dispatching another expert automatically. If `delivery.truncated` is true, retrieve the complete result using `delivery.spill.retrievalHint` first. Confirm that the rejected expert did not start and fix the reported task or permission problem before a new authorized attempt. See the [expert orchestrator reference](../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/README.md).
