---
kind: upgrade-guide
description: "Desktop browser calls require the user-authorized Sidebar page instead of opening a separate CLI browser."
---

# Desktop browser calls require Sidebar authorization

English | [中文](guide.zh.md)

## Change

The shipped Desktop `standard`, `ptc`, `cordis`, and expert presets set the browser tool's `unbound` policy to `refuse`. A call without an authorized Sidebar page now returns a refusal instead of starting the separate agent-browser CLI. Stop, closing the page, and losing its listener do not restore control. Dynamically summoned browser experts use the same Desktop policy. Web and headless profiles retain the default `unbound: cli` behavior.

## Migration

1. Open Browser in the Desktop Sidebar and navigate to the intended page. Select Allow for the calling Session before asking it to operate that page. Use Stop to revoke control; only another explicit Allow restores it.
2. For a custom Desktop preset, set `unbound: refuse` on its `@deepseek-ai/dsh-tool-browser` row. Do not enable CLI fallback to bypass a stopped or unavailable Sidebar page. Existing custom profile patches may override bundled preset rows and must be checked separately.
3. Confirm that a browser call before Allow is refused, an allowed call operates the visible Sidebar page, and calls after Stop remain refused without opening another browser. See the [browser tool reference](../../../../packages/browser-use/tool-browser/README.md#authorized-desktop-page) for the supported same-page commands.
