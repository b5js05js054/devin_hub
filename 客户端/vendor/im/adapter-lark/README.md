# @deepseek-ai/cordis-plugin-im-adapter-lark

English | [中文](README.zh.md)

The pinned Lark / Feishu adapter default-exports `LarkBot`. It retains the OpenAPI subset, event decoding, post and card modes, tenant-token client, resource preparation, and classified publication failures from the supplied source.

## Composition

It requires `satori` and `http`. Mount the separate markdown plugin for GFM conversion. Supply operator-owned application credentials explicitly; a mounted adapter can open a supervised long connection. Publication errors preserve unknown outcomes and must not be interpreted as proof that nothing was sent.

## Source and safety

Original package identity, version, and MIT licensing are preserved. [The IM manifest](../README.md) records fixed sources and all local differences; it retains the original rewrite log rather than presenting this adapter as a verbatim Satori copy.

Importing the package does not log in or send messages. Mounting a real adapter is an explicit operator action; automated acceptance uses offline transports only. No live-login scripts, QR workflows, or real-message tests are included in this copy.
