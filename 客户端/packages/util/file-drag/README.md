# @deepseek-ai/dsh-util-file-drag

English | [中文](README.zh.md)

## Summary

Shared export naming and bytes-only Desktop file-drag types. The root entry is browser-safe and has no shared runtime identity, so Client bundles inline it. Filenames preserve MIME-compatible suffixes, repair known conflicts, remove platform-invalid characters and reserved device names, and fit the 255-byte UTF-8 filename limit. Naming never transforms file bytes.

A native preparation receives authorized bytes rather than a renderer path. Only the main process mints a window-bound opaque handle. Browser transfers use the application-local token media type without exposing paths.

## Model Experience

No tools, prompts, Session events, model tokens, or KV-cache effects.

## Known Limitations and Deferred Work

The naming helper follows the MIME registry; unknown formats preserve a supplied extension. Native preparation deliberately does not borrow arbitrary Host paths.
