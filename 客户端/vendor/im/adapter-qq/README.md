# @deepseek-ai/cordis-plugin-im-adapter-qq

English | [中文](README.zh.md)

The pinned official QQ adapter default-exports `QQBot`. It supports group and C2C chats, text and markdown modes, passive-reply bookkeeping, and the v2 gateway. Platform envelopes and publication outcome semantics remain unchanged.

## Composition

It requires `satori` and `http`. Mount the separate markdown plugin for GFM conversion. `transport: none` permits REST-only operation without opening a gateway; the offline tests additionally intercept all HTTP requests. Operator-owned application credentials are required for a real connection.

## Source and safety

Original package identity, version, and MIT licensing are preserved. [The IM manifest](../README.md) records fixed sources and all local differences; it retains the original rewrite log rather than presenting this adapter as a verbatim Satori copy.

Importing the package does not log in or send messages. Mounting a real adapter is an explicit operator action; automated acceptance uses offline transports only. No live-login scripts, QR workflows, or real-message tests are included in this copy.
