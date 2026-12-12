---
description: "Explicit provider registration for owned browser script environments."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-script-realm

English | [中文](README.zh.md)

## Summary

The `scriptRealms` service owns provider registrations. Creating a realm is explicit: registering a provider allocates no environment. Client Modules owns package realms and asks the registered provider for one only when a Host Loader row requests script isolation.

## Use this package

Mount the registry and an implementation such as the iframe provider. `register(name, factory)` is an effect of the registering plugin and rejects duplicate names. `create(name, { id, signal })` returns a ready environment or rejects if the provider is absent or creation is cancelled. The creator owns disposal of each returned environment; removing a factory does not revoke references already supplied to its callers.

A realm exposes named values by direct reference, executes an external classic script and asynchronously disposes owned resources. Providers must clean partial creation and reject pending execution after cancellation. Failures identify the realm, failed operation and script URL when applicable.

## Model Experience

None; this registry contributes no tools, prompts, Session records or tokens.

#### KV Cache effect

None; this package does not construct model requests.

## Known Limitations and Deferred Work

This API isolates script globals, not operating-system processes or hostile code. Shared references remain callable after exposure, so providers do not promise credential confinement. A security boundary requires a different capability and an explicit protocol; the iframe provider is not one.
