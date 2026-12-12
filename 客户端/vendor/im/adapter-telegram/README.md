# @deepseek-ai/cordis-plugin-im-adapter-telegram

English | [中文](README.zh.md)

A pinned MTProto adapter for a Telegram bot or user account. It default-exports `TelegramBot`; configuration, storage interfaces, rendering modes, resource preparation, streams, and classified errors retain the supplied public exports.

## Composition

It requires `satori`, `http`, and `telegram-store`. The storage interface persists grants before use and serializes state-table writes; `MemoryTelegramStore` is process-local only. Operator-owned `apiId`, `apiHash`, and an account token or exported session must be supplied explicitly.

## Source and safety

Original package identity, version, and MIT licensing are preserved. [The IM manifest](../README.md) records fixed sources and all local differences; it retains the original rewrite log rather than presenting this adapter as a verbatim Satori copy.

Importing the package does not log in or send messages. Mounting a real adapter is an explicit operator action; automated acceptance uses offline transports only. No live-login scripts, QR workflows, or real-message tests are included in this copy.
