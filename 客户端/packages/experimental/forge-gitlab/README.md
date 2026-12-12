# @deepseek-ai/dsh-experimental-forge-gitlab

English | [中文](README.zh.md)

## Summary

Optional GitLab merge-request reads through the user's existing glab credentials.

## Use this package

Mount beside the [Forge registry](../forge/README.md). Configure `command` as a nonempty literal argv prefix and `hosts` as explicitly served lowercase DNS names. The provider performs no command, sign-in or network access while loading.

Reads include status, checks, a unified diff and review discussions. Head revisions are checked again before returning, so a changed head reports `FORGE_STALE`. CLI output is parsed and validated before it becomes provider data. The shared registry owns cancellation, subprocess cleanup, sandbox policy and complete result bounds.

## Model Experience

No tools or messages are added by this adapter. Consumers choose when to read and whether to include results in model history.

#### KV Cache effect

None from provider registration.

## Known Limitations and Deferred Work

Large review pagination and external review writes are not admitted by this provider. Missing CLI, missing user authentication and network failures remain visible errors; this package never logs in automatically.
