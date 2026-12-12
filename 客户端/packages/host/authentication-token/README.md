---
description: "General Host token authentication"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-token

English | [中文](README.zh.md)

## Use this package

This service owns the general launch token, durable browser-cookie signing key, and independent API operators. Its key remains at the existing `client-connection/browser-session` credential record, preserving HTTP cookies and configured lifetimes. The legacy Connection default mounts this provider once; an explicit external composition mounts it as a separate row. The Desktop private credential is never accepted as a general launch token.

Browser cookies publish `purpose: browser`; `/connect` API cookies publish `purpose: api` while retaining the owner principal. Browser configuration consumers use the purpose rather than demoting the API operator’s RPC authority.

## Model Experience

### Host request admission

#### What the model sees

Nothing; Host authentication changes request admission, not model messages, tools, or Session data.

#### Token effect

None; admission does not add model input tokens.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

Application composition owns installation and transport wiring. This package never changes BaiLan relay accounts or licenses. Credentials remain Host-only and must not enter logs, browser bootstrap, or general settings.
