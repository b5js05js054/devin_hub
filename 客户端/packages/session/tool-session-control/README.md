---
description: "Opt-in messages to ordinary Web Sessions with acceptance receipts."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-session-control

English | [中文](README.zh.md)

## Summary

`session_send_message` sends text to another ordinary Session, including one in another Workspace. A running recipient receives steering at its next input boundary; an idle recipient starts a turn, and a cold recipient restores through the Session controller. The receipt confirms inbox acceptance, not completion or a reply.

## Use this package

Mount this optional Host plugin in a Web composition providing `tools`, `sessionController`, and `workspaceRegistry`. It has no configuration fields. Keep it disabled unless Agents may initiate work in other ordinary Sessions.

```yaml
- id: tool-session-control
  name: '@deepseek-ai/dsh-tool-session-control'
  disabled: true
```

Enabling grants runtime-wide ordinary-Session delivery, not access limited to the caller's directory. External bridges enforce their permissions through the tool executor; this package adds no bridge allowlist or permission override. A subagent caller may send to an ordinary Session; subagent targets use the existing `send_message` route instead.

Call `session_send_message({ session_id: "target-id", message: "Please review the result." })` to receive a JSON object containing `message_id`. Sender identity comes from the calling Agent, never model input. The recipient sees `Session <caller session id> sent a message: ` followed by the original text.

### Failures and cancellation

Whitespace-only messages fail with `INVALID_ARGS`. A missing calling Agent fails with `TOOL_CONTEXT_UNAVAILABLE`; self, archived, and subagent-owned targets fail with `SESSION_MESSAGE_SELF`, `SESSION_MESSAGE_ARCHIVED`, and `SESSION_MESSAGE_SUBAGENT_OWNED`. Other controller errors propagate unchanged; the existing tool executor renders their message, but only `HarnessError` failures carry structured error information. Archive state is checked before and after restoration.

Cancellation before acceptance stops waiting and prevents late delivery. Shared restoration already in progress remains owned by the Session controller. Cancellation after acceptance cannot retract input and can still produce `ABORTED`; that result does not prove that nothing arrived. The tool never retries.

## Implementation

The [plugin entry](src/index.ts) uses the existing [Session controller](../../api/session-controller/README.md) resolver and Agent `steer()`. Messages retain the existing `agent-message` source and runtime-owned `senderSessionId`; no Session event format changes are introduced. The pure call presenter displays the target and text. Unloading the contributing fiber removes registration.

## Model Experience

### Tool schema and receipt

#### What the model sees

The description instructs: "Use this tool only when the user explicitly asks you to send a message to another session." Required arguments are `session_id` and `message`; sender identity and permission overrides are absent. Success renders one JSON text block containing `message_id`, acknowledging acceptance only.

#### Token effect

The available schema adds request tokens. Each call appends arguments and a compact receipt or failure to caller history.

#### KV Cache effect

Availability changes alter the tool-schema prefix. Calls and receipts append history without replacing earlier messages.

### Delivered input

#### What the model sees

One steering user message contains `Session <caller session id> sent a message: ` and the unchanged text.

#### Token effect

The recipient's next admitted request includes the sender prefix and message text.

#### KV Cache effect

Delivery appends recipient input without rewriting earlier history.

## Known Limitations and Deferred Work

- **No idempotency or automatic retry** — retain successful receipts; an unknown outcome is not safe to resend automatically.
- **Text only, no reply wait** — no file attachments or completion wait.
- **Resident restoration** — a restored Agent stays under the Session controller, like one opened in the GUI.
- **No loop prevention** — the explicit-user-request instruction is model guidance, not a runtime rate or hop limit.
