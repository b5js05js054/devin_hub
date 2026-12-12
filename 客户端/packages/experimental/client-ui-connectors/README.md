# @deepseek-ai/dsh-experimental-client-ui-connectors

English | [中文](README.zh.md)

## Use this package

This optional experimental plugin adds a Connectors tab to the Plugins page. Load its Host and Client entries explicitly with the MCP manager; it neither installs all connector applications nor starts authorization when the tab opens. New custom MCP entries are saved disabled. Installation, enablement, restart, probe, and account consent require explicit user actions.

## Remote lifecycle

The Host entry owns the `connectors` Remote for profile-owned custom server edits. The Client entry requires `remote`, `slots`, `locale`, and `remote.pluginManager`. It mounts the generated `connectors` and `mcpManager` contributions itself, then consumes both namespaces through an injected child scope. Disposal stops page observations before withdrawing `connectors` and then `mcpManager`. The central API Remote assembly does not supply these two namespaces.

Custom edits use the current profile’s configuration editor and dictionary revision; stale edits are rejected. MCP runtime connections, probe cleanup, and OAuth credentials remain owned by the MCP manager and its providers. Account consent uses the separate connector-account UI.

## Model Experience

Displaying the catalog, reading configuration, and mounting Remote contributions add no model input, token use, or KV Cache changes. Explicitly enabled connector tools can change available model tools; their owning packages document those effects. A probe does not register tools.

## Known Limitations and Deferred Work

Custom server editing requires exactly one editable profile-owned MCP manager and a configuration editor. Entries containing expressions or sensitive literal values do not expose editable raw configuration. A failed action does not imply rollback; inspect its current state before retrying.
