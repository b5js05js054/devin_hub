# @deepseek-ai/cordis-plugin-im-core

English | [中文](README.zh.md)

A pinned IM runtime from the supplied alpha.4 source. It default-exports `Satori`, the Cordis `satori` service; it is not a DSH business package. Original package versions and MIT licensing remain intact. [The IM manifest](../README.md) owns source pins and local differences.

## Public API

`Bot`, `Adapter`, `Session`, `Target`, `InboundMessage`, `MembersPage`, `MessageStream`, `RenderReport`, `PlatformError`, `createResourceFetcher`, and the element vocabulary remain available from the package entry. `./testing` and `./src/testing.ts` expose the offline `FakeAdapter` and reference modes.

The pipeline normalizes content, selects a rendering mode, prepares resources, serializes payloads, and publishes through an adapter. `PlatformError.published` preserves uncertain outcomes; an unknown publication must not be treated as safe to resend. Resource policies bound bytes, redirects, timeouts, and cancellation when supplied.

## Composition and ownership

Load `Satori` before adapters, and load the separate markdown plugin for GFM content. HTTP-backed resources require the HTTP service. The `satori/receive` event is awaited before transport acknowledgement; `send` reports `(bot, result)`. Contributions registered through an owning fiber leave when that fiber is disposed.

This copy targets the client's Cordis rc7 API. `Session.app` is the root context, not the receiving child context. The package does not log into accounts, scan codes, or send messages on import; only an explicitly mounted adapter starts its configured connection.
