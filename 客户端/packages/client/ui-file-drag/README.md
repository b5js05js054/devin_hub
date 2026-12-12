---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-file-drag

English | [中文](README.zh.md)

## Summary

Original-byte file drag preparation.

The fileDrag service prepares a source-owned authorized Blob before the drag gesture. Desktop receives a byte copy and mints an opaque, window-bound handle for a private temporary file. Native start consumes that handle once; cancellation, window navigation, plugin disposal, and application shutdown retire unused preparations.

Same-page browser transfers use an instance-local token rather than a filesystem path. Native drag preparation never modifies the existing Session-bound preview-image token used by the composer. A dedicated export control can start an external drag while the displayed image retains its internal attachment gesture.

## Model Experience

- Tool availability and prompts: unchanged; these are presentation commands only.
- Model-visible state and logs: unchanged; bytes remain transient and never enter Session JSON or layout persistence.
- Tokens and KV cache: unchanged.

## Known Limitations and Deferred Work

Native drag requires the trusted Desktop preload and main-process handlers. The bytes-only implementation copies the file; it does not borrow arbitrary Host paths. OS-delivered temporary copies remain available for `DSH_DESKTOP_FILE_DRAG_GRACE_MS` (300000 ms by default), then are deleted; shutdown also removes them.

See the [Web Client architecture](../../../docs/subsystems/web-client.md) for ownership and composition.
