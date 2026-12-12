---
description: "An explicit same-origin iframe provider for browser script globals and owned cleanup."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-script-realm-iframe

English | [中文](README.zh.md)

## Summary

This Client plugin registers the `iframe` factory on `scriptRealms` without creating a frame. Client Modules uses it only for explicitly script-isolated Loader rows. Ordinary packages retain the main page environment.

## Use this package

Mount the script-realm registry and this provider as ordinary Client rows. On creation the provider appends one hidden, non-focusable, same-origin iframe. `expose()` rejects reserved or existing globals before installing direct references. `execute()` resolves an external classic script URL against the owning page, removes its script element after settlement and reports load or execution errors.

Abort and disposal reject pending script operations, detach listeners and remove the iframe. Disposal is idempotent. Client Modules retains one environment per isolated package, including its chunks and code replacements, and closes it when the package is no longer retained. Plugin teardown remains responsible for its subscriptions and external main-page contributions before the realm closes.

## Model Experience

None; this optional browser provider adds no tools, prompts or model tokens.

#### KV Cache effect

None; this package does not construct model requests.

## Known Limitations and Deferred Work

A same-origin iframe is script-global isolation, not a hostile-code sandbox or a separate operating-system process. Its code can access its parent through normal same-origin browser APIs. Native globals, DOM constructors, timers and viewport belong to the iframe; the provider does not emulate main-page globals. Browser process allocation is controlled by the browser and is not guaranteed by this API.
