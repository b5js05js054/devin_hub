---
description: "Bounded native channels over Desktop shared textures."
kind: "package-reference"
---

# @deepseek-ai/dsh-frame-forwarding

English | [中文](README.zh.md)

## Summary

This optional Host and Client plugin owns channels between trusted native producers and the Desktop document. A channel returns an opaque Host-only TX credential and a renderer RX identity. One connection owns its frame credit, allocation budget, increasing viewport versions, and explicit teardown; credentials are never returned by Remote methods. Viewport sizes, scale, outstanding controls, and event backlog are bounded.

The Host opens no receiver without Desktop shared textures and a compatible receiver path. Native support is probed again for replacement channels. Missing support returns a reason, and channel creation rejects without claiming a native device was exercised. A lost frame invalidates its channel before the producer can write that texture again. Closing waits for receiver resources; no timeout establishes GPU completion.

The Client routes only matching channel/connection/generation metadata, returns discarded leases, and presents a retained view through VideoFrame-capable browser APIs. The generated Remote exposes viewport updates and channel events, not producer credentials. [Office](../client-ui-office-frame-forwarding/README.md) is the current consumer; [Desktop integration](../office-frame-forwarding-bundle/desktop-integration.md) owns shell hooks.

Configuration controls maximum frames, shared window bytes, request deadline, pending requests, and queued events. Defaults are declared in the Config schema. At least three surfaces are required per channel. A native receiver build record must match this platform, protocol 2, and the transferable-TX/producer-local-handle capabilities.

## Model Experience

None, as native preview changes presentation only and creates no model prompts, tools, or Session events.

#### KV Cache effect

None; no model request or retained prefix is modified.

## Known Limitations and Deferred Work

- Native receiver source requires the matching Desktop hop/ingress sink ABI and target C++ toolchain; this task does not build or install it.
- Loader tests with external native fakes establish policy and lifecycle, not actual textures, video timing, GPU-memory reclamation, or platform-device compatibility.
