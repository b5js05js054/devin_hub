---
kind: upgrade-guide
description: "Unattended ACP delegations decline tool permission requests even when the profile sets permission to allow."
---

# Review ACP permission requests in the parent session

English | [中文](guide.zh.md)

## Change

An unattended `@deepseek-ai/dsh-subagent-acp` delegation previously accepted eligible tool requests when its profile set `permission: allow`. The provider still loads that configuration and now declines every unattended permission request. Jobs that relied on automatic approval can therefore end without the requested result.

## Migration

1. Set `permission: reject` on the provider row in the profile overlay for unattended jobs. Choose tasks the external agent can finish with that setting.
2. For interactive text review, configure a trusted local assistant with `sessionCommand: review` in a command-capable profile. Start it with `/review new`, submit the text with `/review send <text>`, then read `/review status`. [Example profile](../../../../examples/acp-session/README.md)
3. Check the displayed tool, input and request ID. `/review allow <id>` approves that text review once. `/review reject <id>` declines it. Verify the outcome with `/review status`. An earlier one-shot job requires a new interactive session.
