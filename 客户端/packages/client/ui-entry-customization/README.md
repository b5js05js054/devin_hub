---
description: "Browse plugins or prepare reviewable Creator drafts from navigation menus."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-entry-customization

English | [中文](README.zh.md)

## Use this package

Mount the browser plugin with Slots, Locale, and UI Workspace. It contributes to the left-sidebar, conversation-view, and right-sidebar guide action menus when their owners declare those locations. The [Web Client architecture](../../../docs/subsystems/web-client.md) owns slot composition and lifecycle.

**Create your plugin** closes the menu and opens a Creator Session with an unsent, region-specific review prompt. Existing nonempty text is appended to rather than replaced; quote nodes and attachments remain owned by the normal conversation draft. The action neither sends the draft nor invokes a model. If Plugin Navigation is present, **Browse plugins** opens its existing list without changing the current Session.

Contributions leave with their plugin fiber. Missing Plugin Navigation hides only the browse action.

## Model Experience

Opening a menu or preparing a draft sends no request and adds no tools or prompt sections. Only a subsequent explicit user send can consume model tokens and affect the Session KV cache.

## Known Limitations and Deferred Work

The owning profile must supply the Creator preset and the three parent menus. This package prepares a reviewable draft; it does not generate, install, or undo a plugin.
