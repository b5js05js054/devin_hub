---
description: "Offer explicit, Session-owned actions below completed answers."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-action-cards

English | [中文](README.zh.md)

## Use this package

Mount the Host service with Agents, Session Projections, and Remote Access, and the browser half with Chat, the Client Gateway, Slots, Locale, and the Session UI adapter. The browser half mounts its own generated action-card Remote for its plugin lifetime; unloading withdraws its controls and namespace. The [Web Client architecture](../../../docs/subsystems/web-client.md) owns browser composition.

A committed, non-interrupted Assistant answer may contain an `action-card` fence with `action`, `title`, `brief`, and JSON `details`. The first valid proposal per turn is offered only from the Session’s own log suffix; delegated Sessions do not offer cards. Rendering, expanding details, and reading the projection perform no action and start no model request.

Kind providers register their details validator, supported verbs, authorization requirements, and executor on `actionCards`. Global verbs require the owner; write verbs refuse read-only Sessions. The executor receives the logged proposal, not caller-supplied proposal fields. Concurrent actions for one card share one operation. The executor owns side effects, receipt publication, cancellation, and recovery.

The browser renders kind-owned controls through `action.cards.body`, keyed by action kind. Controls lock while a request is pending. Unknown kinds remain dismissible. The formal `action-cards/decision` Session event carries the complete latest receipt; it is display state, not model input. A refused or unconfirmed reply is reported instead of an automatic retry.

## Model Experience

The fence is ordinary Assistant text already present in the log. The plugin adds no prompt, tools, model request, or KV-cache mutation. Kind providers separately own any model-visible instructions and additional model cost.

## Known Limitations and Deferred Work

The package does not supply installation or Creator executors. Register a kind provider before offering its controls. Receipts do not establish that a package is installed: an executor must derive that result from the operation it owns.
