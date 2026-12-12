---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-file-actions

English | [中文](README.zh.md)

## Summary

Authorized original-file saves and image copying.

The fileActions service saves original bytes through a source-owned read callback, not the rendered or converted preview. Web returns requested after a browser download request. Desktop accepts bytes only and returns saved with a destination after completion, or cancelled from the native picker. File and image context-menu contributions read workspace files again under the captured Session.

PNG clipboard writes retain original PNG bytes; other supported images are decoded and encoded as PNG for pasting, bounded to 16,777,216 pixels. Clipboard operations never replace downloadable source bytes. Desktop reveal accepts only paths successfully saved by the same live window; renderer URLs and raw source paths cannot request native reads.

## Model Experience

- Tool availability and prompts: unchanged; these are presentation commands only.
- Model-visible state and logs: unchanged; bytes remain transient and never enter Session JSON or layout persistence.
- Tokens and KV cache: unchanged.

## Known Limitations and Deferred Work

Web cannot confirm the saved destination or reveal a downloaded file. Remote images use browser CORS rules; no privileged cross-origin or arbitrary local-file read adapter is provided.

See the [Web Client architecture](../../../docs/subsystems/web-client.md) for ownership and composition.
