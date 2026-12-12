---
description: "Explicit opt-in composition for Desktop native Office previews."
kind: "package-bundle"
---

# @deepseek-ai/dsh-office-frame-forwarding-bundle

English | [中文](README.zh.md)

## Summary

This bundle composes the real [shared-texture bridge](../shared-texture/README.md), [frame-forwarding service](../frame-forwarding/README.md), and [Office consumer](../client-ui-office-frame-forwarding/README.md). There is no separate Office transport wrapper package. The patch inserts the shared service rows before the Office consumer and does not replace the existing PDF converter, document tools, or spreadsheet viewer. It is not activated by shipped default profiles.

A Desktop deployment must provide its generic native transport and the preview owner must declare the native/body action slots; the bundle itself owns no Electron main/preload code. See [Desktop integration](desktop-integration.md) for exact hooks, native dependencies, read-only enforcement, and validation limits. Native availability or attempt failure leaves PDF/table fallback selected. No external account or Office application launch is part of activation.

## Model Experience

None, as native preview changes presentation only and creates no model prompts, tools, or Session events.

#### KV Cache effect

None; no model request or retained prefix is modified.

## Known Limitations and Deferred Work

- The current Desktop transport reports `native-payload-unavailable`; no matching built receiver/hop/ingress payload is delivered. Enabling this bundle does not provide native rendering, and PDF/table previews remain selected.
- Real Windows/macOS device rendering, Office fidelity, and GPU lifetime remain separate acceptance work; Loader tests use external native/engine fakes only.
