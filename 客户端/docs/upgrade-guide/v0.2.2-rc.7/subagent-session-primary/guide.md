---
kind: upgrade-guide
description: "Smart subagent routing now inherits the current main Session model instead of a separately configured primary model for new Sessions."
---

# Smart subagent primary model inheritance

English | [中文](guide.zh.md)

## Change

New smart-routing Sessions use the main Session's current provider/model for primary work. A legacy `smartRouting.primaryModel` route in deployment settings no longer selects a separate primary for new Sessions. Existing recorded policies with an exact primary route and existing child restoration retain their recorded behavior.

The Plugins card exposes a read-only primary rule and one lightweight selector. Choosing the lightweight route authorizes it in the same save. Manual model authorization remains under advanced settings.

## Migration

1. Open **Plugins → Subagent**, enable automatic routing, choose the lightweight model, and save. The card writes `smartRouting.primaryModel: session`; no separate primary selection is required.
2. For deployment-managed settings, set `subagent-model-selection-settings.smartRouting.primaryModel` to `session` or omit it. Retain `enabled: true`, `smartRouting.enabled: true`, and the exact `lightweightModel` route in `allowedModels`. An old primary object is accepted for settings compatibility but normalized to `session` for new roots.
3. Start a new main Session to use the new policy. Its primary delegates follow the main Session model selected when each delegation starts, including subsequent model switches. Already started children keep their own model.
4. Upgrade every process that resumes these new logs. Readers that require an object-valued primary reject the new `session` rule; do not downgrade such Sessions.
