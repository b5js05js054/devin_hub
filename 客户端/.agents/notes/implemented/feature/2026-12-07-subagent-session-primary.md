# Agent Note: Main-Session primary routing for subagents

Status: implemented

English | [中文](2026-12-07-subagent-session-primary.zh.md)

## Problem

A separately configured primary model duplicates the user's main-Session model choice. Changing the conversation model leaves complex delegates on the earlier primary, and routing through an immediate lightweight parent would make deeper complex work inherit the wrong model.

## Decision

New smart-routing policies record `primaryModel: 'session'` and an explicitly authorized lightweight route. The Host resolves the trusted live main Agent through verified parent ownership and samples its current model once when each new delegation enters option resolution, before asynchronous directory or model validation. The resolved provider/model/effort is recorded on the child. Subsequent switches affect only later starts; existing children and cold restoration keep their routes.

Main-Session inheritance is trusted authority, not a new model-selected route. The main model therefore needs no duplicate allowlist entry. This is a scoped addition to [user-authorized model routes](2026-08-24-user-authorized-subagent-model-routes.md): explicit model choices still require that policy's exact allowlist, and merely registering an adapter never grants access. The lightweight selector records its exact authorization in the same settings save.

Historical events with an object-valued primary retain static behavior. New settings normalize omitted or legacy configured primary values to `session` only when creating new root policies. Readers that require a primary route object reject the new literal instead of interpreting it as a route; older policies remain readable without changing their meaning. Fork and external backends retain their existing behavior.

## Alternatives considered

**Snapshot the main model when the root is created.** Rejected because later user model switches would still leave newly delegated complex work on the original route.

**Inherit the direct parent's model.** Rejected because a lightweight child is not the user's primary-model choice. Root ownership must be verified; another live root is not an acceptable substitute.

**Reclassify or retry through a different model after startup.** Rejected because it changes the established child's route and can add unrequested cost. Existing task classification and model-owned effort validation remain sufficient.

## Consequences

- The primary role follows user choice; it does not promise a higher-capability model than the one the user selected.
- A main model switch during option validation cannot retarget an admitted child. Missing live ownership or model capability rejects startup before creating the child.
- Verification must cover root versus direct-parent selection, pending model selection versus the last request, switches during asynchronous waits, lightweight-only authorization, historical static policies, and unchanged restoration and manual denial. The [subsystem reference](../../../../docs/subsystems/subagent.md#task-classification-and-model-policy) owns current routing semantics.
