---
description: "Private Desktop authentication"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-desktop

English | [中文](README.zh.md)

## Use this package

The Desktop process supplies `readSecret()` through its private startup channel. The verifier accepts only one canonical `dsh-desktop-session` cookie carrying that 32-byte base64url secret. It neither persists the secret nor exposes a tokenized login URL. Mount Connection in `authentication: external` mode; no general token provider is created implicitly.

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
