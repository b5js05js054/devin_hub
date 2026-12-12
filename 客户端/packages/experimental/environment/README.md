# @deepseek-ai/dsh-experimental-environment

English | [中文](README.zh.md)

## Summary

Optional registry for named execution hosts. Mounting this package registers the existing local execution providers without changing any Session or tool target.

## Use this package

Configure `hosts` with explicit `id`, `label`, `kind: local` and an absolute `cwd`. Each configured host exposes that directory as its independent default base without replacing the filesystem provider. `local` is reserved for the existing host. Registration performs no process launch or network access. Other providers register paired execution capabilities through `register`; every registration belongs to its calling Cordis fiber and disappears on disposal.

Browser consumers import host identities and metadata from `/types`; the Host entry also re-exports them. `capture` freezes one exact registration without opening it; removal or replacement before or during opening rejects. `open` captures and opens immediately, refusing removed hosts instead of selecting local. The returned filesystem and directory validator refer to the same execution world. Directory validation resolves canonical provider paths, rejects missing or non-directory targets and preserves caller cancellation.

## Model Experience

The registry alone adds no model tools, messages or tokens. Consumers own target selection and durable model-visible context.

#### KV Cache effect

None from this registry; it does not modify prompt assembly.

## Known Limitations and Deferred Work

SSH providers and environment-aware tool dispatch require explicit composition. A registry entry alone does not redirect existing tools or widen their sandbox.
