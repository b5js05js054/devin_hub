# Execution environment selector

English | [中文](README.zh.md)

Optional, experimental owner-only selection of an execution host and working directory from the conversation header. The [environment registry](../environment/README.md) and [tool-environment owner](../tool-environment/README.md) own registration and tool execution rules. This package adds no provider, login flow, SSH command, sandbox override, or default-profile activation.

## Use this package

Load this Host plugin and its browser face only in an explicitly opted-in profile that already supplies `agents`, `environments`, and `toolEnvironments`. The browser face mounts this package’s generated Remote methods and contributes to the existing Session header utilities slot. The `startup` build entry exposes the same Host service; it is not a second selector or an automatic activation hook. Do not mount both Host entries in one tree.

Open **Execution environment**, choose a registered host, enter a directory on that host, and select **Confirm environment**. Editing or cancelling records nothing. Directory validation and canonicalization belong to `toolEnvironments.set`; selection does not move the original Session workspace or change file permissions. The tool owner’s existing logged selection also supplies subsequent tool execution and the Client projection. No additional model request is made.

## Access and failures

`environmentOption.list` returns metadata without opening any host. `current` and `setSelection` name an exact Session resource and require its already-live ordinary Agent; they never resume a cold Session. Every method checks the invocation’s owner identity independently of any non-owner Gateway grant. The Client uses existing global and Session access sources, and the Host remains authoritative.

The dialog shows loading, no-host and localized failure states. Invalid directories preserve the previous selection and allow correction. Unavailable or uncertain requests require a deliberate reload of the current selection before another confirmation; there is no automatic mutation retry or fallback to local. An unavailable registered provider stays unavailable. Host withdrawal aborts and awaits its outstanding selections. Client withdrawal removes the header contribution, ends pending requests, and withdraws its generated Remote methods without deleting a committed selection.

## Model Experience

### Explicit host selection

#### What the model sees

Indirectly, through the [tool-environment owner](../tool-environment/README.md): this UI delegates a confirmed host and directory to its existing selection operation and adds no separate prompt or event.

#### Token effect

Opening and editing the selector makes no model request and contributes zero direct tokens.

#### KV Cache effect

The selector has no independent cache policy. Its confirmed selection delegates context changes to the existing tool-environment owner.

## Known Limitations and Deferred Work

The selector accepts a typed path rather than browsing directories. It changes only future host-aware tool calls; it does not migrate running processes, terminals, browser sessions, or the original workspace. Provider registration and credentials remain deployment-owned. Metadata reads do not establish connectivity, and this package does not promise SSH or provider availability.

The package-local [acceptance plan](tests/PLAN.md) lists the Loader/Gateway and rendered-header checks. Built browser layout, actual SSH providers, root composition, generated faces and full build verification remain centralized Lead checks; they are not implied by a passing source-level test.
