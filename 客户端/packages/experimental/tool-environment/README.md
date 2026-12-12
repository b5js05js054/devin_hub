# @deepseek-ai/dsh-experimental-tool-environment

English | [中文](README.zh.md)

## Summary

Optional durable execution-host selection. Trusted callers validate and commit one host and directory per Session without changing its original workspace or existing processes.

## Use this package

Mount with the environment registry, execution-world service, filesystem, sandbox policy, working-directory service, tools, Session projections and system prompt. `set(agent, { host, cwd }, signal)` validates the registered provider and canonical directory before appending a whole `plugin:tool-environment/selection` record. A relative directory uses the current directory on the same selected host, or that host’s configured default when switching. Missing directories, cancellation and failed opening leave the previous selection unchanged. Concurrent changes serialize per Session; repeating the same selection adds no record.

Browser consumers import selection and projection types from `/types`. `selectionOf` reads the registered `toolEnvironment` projection. Unset state uses the existing local Session directory; resume and fork replay committed selections. Invalid durable records refuse execution instead of selecting local implicitly. Missing projection registration fails with `HOST_SELECTION_UNAVAILABLE`; it is not an unset selection. Removed providers remain unavailable.

`allowHostSwitch` defaults to `false`. The `change_host` executor rejects model-originated calls with `HOST_SWITCH_DISABLED` while disabled, including direct tool execution. Trusted callers can still use `set`. Selection never changes sandbox permissions, logs in, launches SSH or restarts terminals.

## Model Experience

`change_host` reports the committed host and canonical directory. The selected host and directory contribute required runtime context through the system-prompt service, which logs the context snapshot in the normal request path. The selection record contains no credentials or provider objects.

#### KV Cache effect

Host changes update runtime user context rather than the cached system-prompt prefix. Each committed change retains one small plugin record.

## Known Limitations and Deferred Work

Filesystem and command consumers must explicitly resolve the execution-world service; mounting selection never replaces ambient services. A root call captures selection and standing policy synchronously, opens the exact registered provider only when needed and shares it with nested calls. The original workspace root remains unchanged on the same filesystem; another filesystem must map that root through `processPathFromHostPath`. Under a restricted standing policy, a different filesystem and any paired shell must declare confinement or the entire selected world is unavailable, including reads. No Host shell fills a missing selected capability. SSH connections and client selectors require separate providers and consumers.
