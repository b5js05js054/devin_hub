---
description: "Read-only browser references to explicitly public volatile Host configuration."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-config

English | [中文](README.zh.md)

## Summary

This package owns the types of browser-synced plugin configuration. Client Modules owns projection, transport data and activation lifetime; this package installs no parallel configuration service.

## Use this package

Declare the shared Config with a Host schema. A Client entry without its own Config schema receives `SyncedConfig<Config>` through `apply(ctx, config)`. Only top-level Host fields marked `volatile()` are eligible. The Host removes secret fields and undeclared nested properties before publication. Ordinary fields never cross into the browser.

Each field supports `get()`, `getSnapshot()` and `subscribe()`. Keep the reference, not a captured value. Snapshots are read-only and retain identity between changes; all changed fields are committed before any subscriber runs. An absent field reads `undefined`, including secret fields, unavailable Host values and schema-version differences. Inject the bare observable into a renderer-owned `hooks` compartment rather than implementing subscriptions in business components.

`ctx.config.resolveConfigByPackage<Config>(packageName)` returns the current activation's read-only Config or `undefined` when no activation exists. An activation stops receiving values when teardown starts. Its successor receives a new Config object.

## Authorization

The public graph and unattributed index injections contain safe schema defaults. Only `ClientModuleRegistry.graphForPrincipal()` with an authenticated owner principal may contain effective Host values. Non-owner principals, including expert and BaiLan clients, receive defaults. A carrier must use the authenticated principal for both initial publication and each live graph; this package never elevates an unclassified request to owner.

## Model Experience

None; browser configuration adds no tools, prompts, Session events or tokens.

#### KV Cache effect

None; this package does not construct model requests.

## Known Limitations and Deferred Work

Only schema-declared, JSON-compatible volatile values are synced. Unknown or opaque object schemas are not an approval to serialize arbitrary Host data. A Client entry with its own Config schema cannot also consume nonempty synced Config. Cross-process configuration writes and persistence are outside this read-only API.
