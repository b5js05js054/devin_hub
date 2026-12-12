---
description: "Host credential verification"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication

English | [中文](README.zh.md)

## Use this package

Credential providers register ordered verifiers through `ctx['connection.authentication']`. Providers create independent Peers in their own scope; unloading the scope withdraws its verifier and aborts its Peers. Transport consumers still enforce Host and Origin before asking this registry. Verification exceptions are reported without headers and fail closed. Shared browser programs import only the structural registry and Peer options from `./types`; the package root owns the Node Peer implementation.

Verifiers may return a Peer directly or an identity with `purpose: browser|api`; direct Peers and omitted purposes retain browser behavior. The registry publishes this fact separately from the principal. API credentials retain their RPC authority but cannot authorize a browser index or receive owner-only browser configuration.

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
