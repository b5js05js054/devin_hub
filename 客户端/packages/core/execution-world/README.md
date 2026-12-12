---
description: "Resolve paired file and command capabilities once for each tool execution tree without replacing host services."
kind: "package-reference"
---

# @deepseek-ai/dsh-execution-world

English | [中文](README.zh.md)

## Summary

`executionWorlds` captures one execution selection synchronously after the ordinary tool guards admit a call. Opening the selected world and validating its directory wait until a consumer calls `resolve(exec)`. Unrelated tools perform no filesystem I/O.

## Use this package

Mount this service with `tools`, `fs`, and `workingDirectory`. Filesystem tools and one-shot Bash and PowerShell tools require it. Without a selection provider, it captures the existing filesystem, optional shell, Session directory, and standing sandbox policy. Agentless calls retain each provider's default directory.

An optional selection owner registers one synchronous capture function. Returning `undefined` means no explicit selection; returning a lazy resolver commits that selection to the root execution. Opening failures and missing selected capabilities reject instead of falling back to the host. Provider registrations belong to their calling plugin's effect and cannot silently replace one another.

Root executions own opaque runtime-issued tokens. Nested executions inherit their active parent's captured selection and resolved promise, including calls from a Host `run_code` program. A later selection change applies to later roots, not pending leaves. Settled or unknown tokens cannot reopen an execution. The service never replaces `ctx.fs`, `ctx.shell`, tool definitions, or tool guards.

The selected provider supplies one path namespace and a same-world sandbox policy. A remote selection must map the original workspace root through its filesystem's real host-path mapping; a directory change is not permission to widen that root. Mutating consumers pass the captured policy to their executor. One-shot approval continues through each existing tool's approval path.

Default worlds also capture an optional `terminal` capability: shell discovery, executable lookup, PTY allocation, optional confinement and a standing-policy recheck bind synchronously to the same providers. Each bound call checks its captured provider lifetime and fails with `WORLD_PROVIDER_UNAVAILABLE` after removal instead of using a replacement. The visible-terminal backend consumes it together with the world's filesystem, directory and launch policy. An explicitly selected world without this capability is refused with `WORLD_CAPABILITY_UNAVAILABLE`, even when it shares the default filesystem; no host name or filesystem identity grants terminal authority.

## Model Experience

### Execution results

#### What the model sees

This service adds no tool or prompt section. Consumers retain their ordinary result formats and structured failures. A selected world without command execution cannot run commands through a host fallback.

#### Token effect

No additional prompt tokens. Returned tool content retains the consumer's existing accounting.

#### KV Cache effect

No stable system-prefix changes. Selection notices and durable state belong to the optional selection owner.

## Known Limitations and Deferred Work

The filesystem suite, one-shot Bash and PowerShell tools, and optional browser-panel terminals consume this resolver. The ordinary shell terminal backend, Host programs, language servers, attachments, and other consumers retain their existing providers. Selected-host PTY providers require an explicit paired terminal capability; selection does not migrate existing processes or synchronize files.
