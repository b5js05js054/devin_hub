# @deepseek-ai/dsh-experimental-forge

English | [中文](README.zh.md)

## Summary

Optional code-host registry for verified PR and MR reads and local Git inspection. Loading does not log in, poll or post.

## Use this package

Mount with subprocess, sandbox, sandbox policy and working-directory providers. Provider plugins register explicit served hosts. HTTPS URLs resolve only through a currently registered provider; removing a provider never redirects reads elsewhere.

The `./types` entry exports provider-neutral request and result declarations without loading the Host service.

`read` returns status, checks, unified diff and discussions. Providers compare the head before and after the read and refuse changed revisions. Bodies remain untrusted Markdown source. `local` reads the current branch, status and working-tree diff without checkout or file mutation.

Commands use literal argv through the managed subprocess provider, preserve the Session file policy, await process cleanup, disable interactive prompts and lazy Git fetches, and fail rather than silently truncate output. `timeoutMs`, `graceMs`, `maxOutputBytes` and `gitCommand` configure bounds.

`allowWrites` defaults to false. Disabled writes fail before executing a command. No retry is automatic; callers must treat failed external mutations as potentially unknown outcomes.

## Model Experience

The registry declares no model tools or automatic context. Optional UI consumers read data only after a user action.

#### KV Cache effect

None without a model-facing consumer.

## Known Limitations and Deferred Work

External write adapters, pagination of large reviews and installed-CLI authentication checks require separate provider support. Credentials remain user-owned; this package never signs in.
