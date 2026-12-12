---
description: "Select native tool entry points while preserving scoped admission and nested definition inspection."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-registry-native

English | [中文](README.zh.md)

## Summary

Install an explicit native root for the mounting scope. Every currently admitted tool remains directly callable; inherited restrictions and Agent-specific availability still apply. Existing `ctx.tools.get()` and `schemas()` readers continue to inspect actual nested definitions.

## Use this package

Load this function plugin after `@deepseek-ai/dsh-tools`. It has no configuration fields.

```yaml
- name: '@deepseek-ai/dsh-tool-registry-native'
```

One scope admits one live root. A scoped root shadows an ancestor root. Unloading the selected root makes that scope unavailable rather than falling back to a broader registry; reload a root before executing more calls. The existing `agent-tool-presentation` plugin retains its own presentation lifecycle.

## Further Exploration

- [Tool registry](../tools/README.md) — frozen model-step definitions, admission, execution and legacy inspection.
- [Tools subsystem](../../../docs/subsystems/tools.md) — shared service vocabulary.

## Model Experience

### Tool declarations

#### What the model sees

The currently admitted tools as separate native schemas. A model step keeps frozen definitions; later registrations and replacements wait for the next step.

#### Token effect

Schema cost is proportional to the admitted tool definitions; this plugin adds no prompt text.

#### KV Cache effect

Stable while admitted definitions remain unchanged; later declaration changes may invalidate the schema prefix.

## Known Limitations and Deferred Work

- An explicit unloaded root does not restore a previous root or the default presentation.
- This plugin selects entry points; it does not add tool permissions or change tool implementations.
