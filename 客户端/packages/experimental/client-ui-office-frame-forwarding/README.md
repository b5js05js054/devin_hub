---
description: "Optional local Desktop read-only native Office preview."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-frame-forwarding

English | [中文](README.zh.md)

## Summary

The [optional bundle](../office-frame-forwarding-bundle/README.md) mounts the Host `officePreview` service and its Client presentation. It stays out of shipped defaults. Native registration requires the Desktop frame-forwarding Client and a local Host runtime whose `officeKit.discoverRuntime()` reports native preview support. No engine is installed, downloaded, or opened by capability discovery.

Every Office executor rejects non-owner Remote invocations before inspecting files, documents, or native runtime state; trusted in-process calls without an invocation remain supported. The Host authorizes explicit Session file paths through the existing filesystem provider, reads a bounded regular-file snapshot, and opens only DOCX/XLSX/PPTX through public `ctx.officeKit.openDocument`. It forces a read-only engine, limits public commands to selection/navigation/copy, refuses character/content input, and exposes no save or snapshot operation. Each tab occurrence and source revision owns its document and channel. Operations serialize per view; unrelated views remain independent. Release is idempotent, orphan documents expire, and disposal waits for late open cleanup.

Client code retains the upstream selection, zoom, page geometry, sheet/slide navigation, viewport generation, texture-credit recovery, static page preview, and slideshow mechanisms. All visible controls use locale dictionaries. Native opening, engine events, rendering, transport, or video failure reports unavailability to the preview owner, which retains the existing PDF or spreadsheet/table fallback. Ordinary Web and remote/nonlocal files do not acquire native preview.

Resource, operation, frame, reconnect, page-preview, render-backend, and orphan-retention limits are declared by Config. Native drawing requires Ganesh or Graphite. [Desktop integration](../office-frame-forwarding-bundle/desktop-integration.md) documents the exact main/preload/Host and preview-owner hooks.

## Model Experience

None, as native preview changes presentation only and creates no model prompts, tools, or Session events.

#### KV Cache effect

None; no model request or retained prefix is modified.

## Known Limitations and Deferred Work

- Requires Kit 0.2.4 `/editor`, a preview-capable native engine, compatible Desktop receiver/hop/ingress, and local filesystem authorization.
- Actual Office selection alignment, zoom/page/sheet timing, clipboard, animation, fullscreen, adapter loss, and GPU cleanup need authorized native-device acceptance; fake-engine/texture tests are not that evidence.
- Office editing and saving are deliberately unsupported; engine fidelity and hidden comments follow Kit behavior.
