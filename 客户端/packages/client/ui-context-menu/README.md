---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-context-menu

English | [中文](README.zh.md)

## Summary

Typed context menus for captured objects.

The window-local registry accepts session, workspace, file, directory, URL, image, panel, and tab targets. External plugins extend ContextMenuTargetMap and register ordered contributions. A gesture copies its target before metadata preparation, so changing the selected Session or tab cannot redirect an open action. Providers may observe permission snapshots, prepare asynchronously, and withdraw on unload. Disabled and withdrawn actions cannot run; selection executes once.

The shared Menu primitive owns themed rendering, keyboard navigation, nested actions, viewport clamping, and blur. UI owners call the injected useContextMenu().getTriggerProps(target) for right-click, ContextMenu, and Shift+F10. An undefined target keeps native browser behavior. The optional trigger opener id is passed to the menu as `open(target, point, { opener })` and remains published until that occurrence closes.

## Model Experience

- Tool availability and prompts: unchanged; these are presentation commands only.
- Model-visible state and logs: unchanged; bytes remain transient and never enter Session JSON or layout persistence.
- Tokens and KV cache: unchanged.

## Known Limitations and Deferred Work

Actions appear only at explicitly wired UI owners. This package does not intercept arbitrary DOM nodes or automatically migrate every existing menu.

See the [Web Client architecture](../../../docs/subsystems/web-client.md) for ownership and composition.
