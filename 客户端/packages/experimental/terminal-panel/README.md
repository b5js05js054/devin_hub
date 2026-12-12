# @deepseek-ai/dsh-experimental-terminal-panel

English | [中文](README.zh.md)

## Summary

The optional `panel` terminal backend opens the existing controller's browser-visible Agent shells. It preserves the six persistent-terminal tools and leaves the separate `shell` backend unchanged. Two read-only tools inspect user-controlled terminals.

## Use this package

Mount with `terminals`, `executionWorlds` and `tools`. The `panel` backend and read-only tools register only while `terminalController` is available, including when the controller arrives later; controller removal disposes those contributions. Select `terminal_open` type `panel` explicitly; loading the plugin creates no process. The backend requires the calling execution tree's captured PTY, filesystem, directory and standing policy. A selected world without a paired PTY is refused, including a local alias sharing the default filesystem; it never launches through a Host fallback.

Startup requires actual nonempty output, output silence and positive foreground readiness before `startupTimeoutMs`. A PID alone is not readiness. Sends mark rendered logical output lines, return `stdin_read`, `inferred_idle`, `timeout` or actual `session_exit`, and report scrollback loss. Silence and timeout never establish process exit. Cancelling a wait sends no signal; use an explicit authorized `terminal_signal` when interruption is intended.

The first nonempty accepted browser write permanently transfers control to the user. Model send, signal and close then fail with `TERMINAL_USER_CONTROL`; reads remain available and close never returns a false `closed` result. The backend releases its waits and screen marks during disposal. A transferred process remains owned by the terminal controller until user close, Session teardown or Host teardown. Agent mutations also recheck the captured policy provider; changed authority requires a new terminal.

`user_terminal_list` and `user_terminal_read` inspect only the main conversation's user-controlled terminals, including transferred Agent terminals. Reads apply terminal escape sequences before returning bounded rendered text and line metadata. Their complete model-facing content, including JSON metadata and truncation notice, is limited by `maxReadBytes` (default 65536 UTF-8 bytes). Subagents cannot open or inspect these terminals.

`backendType` defaults to `panel` and cannot be `shell`; initial `cols` and `rows` default to 160 and 40. Startup silence/deadline default to 300/15000 ms; prompt silence/probe interval to 300/1000 ms; idle silence/send deadline to 3000/30000 ms. Prompt silence cannot exceed idle silence, idle silence cannot exceed the send deadline, and startup silence cannot exceed the startup deadline.

Agent allocation, serialized takeover enforcement and the Host-owned terminal roster belong to the [terminal controller](../../api/terminal-controller/README.md).

## Model Experience

The two read-only schemas consume prompt tokens. Explicit startup, send and read results enter tool history; ongoing terminal output is not injected automatically. Screen text is untrusted data, not instructions.

#### KV Cache effect

Tool declarations stay stable while mounted. Terminal results append to history instead of replacing the system prefix.

## Known Limitations and Deferred Work

Processes and screens are transient and cannot be restored after Host teardown. Existing selected-host providers expose no paired PTY and are refused; SSH terminal support requires an explicit provider implementation. Readiness is an inference from output and foreground facts, not a command completion guarantee. Browser roster display belongs to the Client plugin.
