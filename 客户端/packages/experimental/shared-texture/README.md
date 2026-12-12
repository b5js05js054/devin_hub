---
description: "Shared-texture service definitions and the Desktop renderer bridge."
kind: "package-reference"
---

# @deepseek-ai/dsh-shared-texture

English | [中文](README.zh.md)

## Summary

The optional Host plugin provides an exclusive `ctx.sharedTexture.claim()` when Desktop exposes `desktopTextureTransport`. This experimental package owns the provider, capability validation, native hop, and claim lifecycle; the release app owns only the generic process carrier and imports no experimental service. Without the descriptor the plugin provides no Host service. The Client entry provides the preload bridge only when `dshDesktop.textures` exists. Ordinary Web documents expose no shared-texture service.

A delivered lease borrows one VideoFrame. The consumer releases it after submitted GPU work completes; delivery failure and invalidation are not successful release. An explicit release or caller-scope disposal cancels pending claim operations, rejects late replies, and closes its native connection once. Carrier loss invalidates the provider; unloading it removes its listener without closing the app-owned carrier, so a reload can reuse a live carrier. Producer native handles and credentials never enter Client requests.

Capability replies cross private process IPC and are validated here. The provider reports Main's support and reason without exposing PID, addon path, or ingress to callers. A supported reply requires a positive PID, absolute addon path, and nonempty ingress endpoint. The first `nativeSink` call loads only that advertised addon and shares its connection across concurrent requests; native loss or a changed Main descriptor invalidates the cached sink. Adapter discovery uses Main's Windows control and opens no native hop. An unsupported reply never loads an addon or creates a sink.

The opt-in [Office bundle](../office-frame-forwarding-bundle/README.md) composes this Client bridge with [frame forwarding](../frame-forwarding/README.md). [Desktop integration](../office-frame-forwarding-bundle/desktop-integration.md) defines shell hooks and packaging requirements.

## Model Experience

None, as native preview changes presentation only and creates no model prompts, tools, or Session events.

#### KV Cache effect

None; no model request or retained prefix is modified.

## Known Limitations and Deferred Work

- The current Desktop carrier reports `supported: false` with `native-payload-unavailable`. No matching hop/ingress or built receiver payload is delivered; this provider does not enable native preview or substitute a JavaScript sink. Existing PDF/table previews remain the fallback.
- Fake texture tests do not validate GPU synchronization, adapter identity, device loss, or native frame import.
