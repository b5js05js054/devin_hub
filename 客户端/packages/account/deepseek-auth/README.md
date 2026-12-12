---
description: "Host-only official DeepSeek account and API-key request authentication."
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-auth

English | [中文](README.zh.md)

## Use this package

Mount this service before official DeepSeek consumers. Each consumer declares accepted credential kinds, billing selection, and its destination. `candidates()` returns lazy `configured()` and `resolve(signal)` operations; `authorize()` resolves the first available credential. Store errors and unusable credentials stop selection rather than silently charging another credential. Neither operation contacts the destination.

The official API-key fallback is `DEEPSEEK_API_KEY` at `https://api.deepseek.com`; it is not sent to the deployment selected by `DEEPSEEK_BASE_URL`. Model providers connect their own deployment and credential reference through an effect-owned `connect()` registration. Account defaults may follow `DEEPSEEK_BASE_URL`, but the account provider still authorizes the actual destination. Absolute destinations must share the selected deployment's origin and contain no embedded credentials.

## Model Experience

### Official request authentication

#### What the model sees

Authentication changes request headers, not model messages, tool definitions, or Session data. It never substitutes for BaiLan relay-license, relay-account, or llm-relay.

#### Token effect

None; credential selection adds no model input tokens.

#### KV Cache effect

None; authentication does not alter the model-visible prefix.

## Known Limitations and Deferred Work

Authorization values contain secrets and remain Host-only: never log, persist, inject into the browser, or return them through Remote methods. Consumers own transport deadlines, redirect refusal, HTTP rejection handling, and request cancellation after account withdrawal. This package uses the current account provider's `resolveToken` and `rejectToken` operations; it does not start sign-in or change accounts.
