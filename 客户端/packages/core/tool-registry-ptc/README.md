---
description: "Select the guarded run_code entry while preserving scoped bindings, canonical results and nested definition inspection."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-registry-ptc

English | [中文](README.zh.md)

## Summary

Install an explicit PTC root using the existing guarded `run_code` executor. Models call `run_code` directly and invoke admitted tools through the generated program bindings. Native policy, cancellation, sub-dispatch logging, canonical JSON results and image handling remain owned by `dsh-tools`.

## Use this package

Load this function plugin with `tools`, `systemPrompt` and a supported `ptcRuntime` service. It has no configuration fields.

```yaml
- name: '@deepseek-ai/dsh-tool-registry-ptc'
```

The plugin retains actual end-tool definitions for existing `ctx.tools.get()` and `schemas()` consumers. Direct end-tool calls are denied; generated bindings still enforce current scope restrictions and availability. Explicit lossless-JSON program returns remain canonical output. Runtime syntax and memory retention follow the selected provider, not this root.

One scope admits one live root. Unloading its PTC root makes that scope unavailable rather than widening to native entry points. Reload a root before further execution. The existing `agent-tool-presentation` plugin retains its presentation lifecycle.

## Further Exploration

- [Tool registry](../tools/README.md#ptc-mode) — guarded bridge, generated bindings, output and nested policy.
- [Node runtime](../../ptc-runtime/ptc-runtime-node/README.md) — scoped REPL, Script syntax, output budgets and memory lifetime.
- [Tools subsystem](../../../docs/subsystems/tools.md) — shared service vocabulary.

## Model Experience

### Program entry

#### What the model sees

Only the `run_code` schema, the direct-call restriction and generated declarations for currently admitted bindings. Each model step freezes the same definitions used by its nested calls.

#### Token effect

One transport schema plus generated SDK text replaces separate end-tool schemas; this does not guarantee fewer tokens.

#### KV Cache effect

Stable while the entry schema, runtime instructions and binding definitions remain unchanged.

## Known Limitations and Deferred Work

- This plugin supplies only the existing `run_code` root; arbitrary program-entry names and separate binding catalogs are not exposed.
- Root unload blocks execution until replacement; it never grants a native fallback.
- Retained runtime objects are process-local and are not serialized into Session persistence.
