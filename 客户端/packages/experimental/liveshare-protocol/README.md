---
description: Validated LiveShare frames and provider-neutral reader identities.
kind: package-library
---

# @deepseek-ai/dsh-experimental-liveshare-protocol

English | [中文](README.zh.md)

## Summary

This browser-safe library gives the optional LiveShare Host and its external transport a shared provider/tenant/subject identity and JSON frame codec. It installs no service, opens no connection, and provides no OAuth login or Relay database.

## Wire behavior

The request uses the upstream `share-rpc` envelope with a positive safe-integer correlation id, an authenticated actor outside the opaque body, and a `share-rpc-res` response echoing that id. Unknown or malformed frames are rejected; the Host enforces its complete UTF-8 byte limit before decoding and before emitting an answer. A valid identity in JSON is not authentication: only a trusted transport may bind it to a reader.

The local Host accepts ordinary call and stream-open/next/cancel operations. It does not claim compatibility with every upstream capability, worker IPC frame, external Relay release, or viewer asset carrier. Frame parsing grants no read, write, or fork permission.

## Model Experience

The library emits no prompt, model request, tool, or Session event.

### KV-cache effect

None; frame and identity codecs do not change model input.

## Known Limitations and Deferred Work

- OAuth validation, TLS, signed identity assertions, network replay protection, external Relay storage, and deployment are owned by the external transport and are not implemented here.
- Only the documented local protocol subset is implemented. An independently deployed Relay needs its own compatibility and authentication acceptance tests before use.
