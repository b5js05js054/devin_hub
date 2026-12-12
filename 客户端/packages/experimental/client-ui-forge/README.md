# @deepseek-ai/dsh-experimental-client-ui-forge

English | [中文](README.zh.md)

## Summary

Optional owner-only code-review panel over the current [Forge registry](../forge/README.md). Loading either entry does not sign in, execute a CLI command or contact a code host.

## Use this package

Mount beside `agents` and `forge`. `forgePanel.read` names an existing Session and a supported change-request URL; it uses only that Session's already-live Agent and never creates or resumes one. Each call names its Session resource and checks the invocation's owner identity before reading through Forge.

Read results reuse Forge's head verification, command bounds, cancellation, sandbox policy and managed subprocess cleanup. Discussion bodies and diffs are untrusted text. A failed read reports a structured `forgePanel/read-failed` error with its provider code when available; no retry is automatic.

The browser entry mounts its own generated Remote contribution and adds Code review to the Session header utilities. Opening the panel makes no code-host request. Read change request explicitly opens a one-shot resource for the entered URL; checks, head, diff and discussion text remain read-only. Closing the panel releases that resource. The panel uses the application locale and theme; unloading it removes its UI, resource provider and Remote contribution.

## Model Experience

This package registers no model tool and adds no model context.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

Local Git inspection, worktree creation and an opt-in bundle are not supplied by this read panel. GitHub and GitLab providers currently reject external review writes; the panel displays that limitation instead of offering a successful post action. Forge keeps `allowWrites` false by default.
