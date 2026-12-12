---
description: Opt-in Session sharing with independent permissions and Host execution checks.
kind: package
---

# @deepseek-ai/dsh-experimental-liveshare

English | [中文](README.zh.md)

## Summary

This optional Host and Client package shares one Session with authenticated reader identities. It is disabled by default, is not in shipped profiles, and never publishes a public link when loaded. LiveShare identity is independent of BaiLan's `llm-relay` login and license.

## Configuration

An explicit profile overlay enables the Host; `enabled: false` is the default. A deployment that enables it supplies a separate `viewerProvider` and `viewerModel`, `maxFrameBytes`, and `maxStreamsPerReader`. The route is an owner-authorized inference capability, not a viewer-selectable provider or an inherited owner default. No token, API key, shell, filesystem, credential store, or arbitrary Remote method is exposed to a viewer.

The owner creates a process-local share and grants an authenticated provider/tenant/subject identity three independent permissions: `read` reads the selected Session, `write` queues text or cancels conversation input, and `fork` creates an actor-owned child. Writing does not imply reading; forking permits driving that actor’s own child but never writing the source. The transport must authenticate the actor before `connect`; no anonymous HTTP join endpoint is installed.

## Execution and lifecycle

The Host dispatches through the real Peer and Gateway, with one policy binding per visible Session. It refuses viewer input while an owner or another reader owns the source turn, and accepts queued text only: no uploads, steering, manual continuation, or slash commands. Viewer turns capture the configured model route before prompt assembly and are denied every tool by the real executor, including direct calls that bypass UI visibility. When a source viewer turn becomes idle, its previous owner model choice is recorded again unless the owner selected a different route during that turn. Forks inherit a recorded event prefix, not an owner tool scope or owner model selection; each child belongs to one share and one actor. Repeated fork operation ids return the same child.

Revocation invalidates the old reader generation, aborts open readers and streams, and stops affected viewer work. A later grant never revives an old Peer; a newly admitted Peer for the same share and actor can drive an existing child only while its current grant permits forking. Revocation cannot undo input or output already committed. Unloading the plugin stops its owned work before releasing its enforcement; no share survives a Host restart or HMR reload.

## Client projection

The browser half owns an instance-local projection of a remote Session over the same protocol. Initial and incremental frames come from the Host Session controller; disconnect or revocation clears retained remote content rather than showing a stale authorized view. Each projection closes its own Host stream, aborts a pending read, and waits for its iterator to finish without closing other streams on the same reader. The projection has no global active Session and cannot turn a button's visibility into authorization.

## Browser controls

The optional Client entry adds **Share session** to the existing Session header. The owner enters an identity verified by the deployment and selects read, conversation prompt/cancel, and fork independently; entering an identity is not authentication. Grant and Stop sharing use this package's generated Remote methods. The opaque share ID remains visible after creation, including when a grant cannot be confirmed. Closing the dialog or leaving a Session does not revoke a grant.

A separately authenticated carrier supplies `liveshareViewer` with `{ sessionId, transport }` before the viewer UI boots. `transport` implements `ViewerTransport`: its authenticated actor, a permanent closed signal for that join, and complete-frame exchange. The existing Client projection is exposed as a credential-free resource and rendered in the existing main panel; no second Connection or Session cache is created. The viewer shows committed user and assistant text from the current history window, including later events, or loading, empty, and closed states. It loads no remote links, images, or attachments and exposes no Send, Cancel, or Fork command. Closing the resource releases its Host stream; revocation erases displayed content, and a later grant does not silently rejoin a closed reader.

## Model Experience

Only a granted source `write` operation, or `fork` on that actor’s own child, submits viewer text to the configured model. Reads, ACL changes, and fork creation submit no model request. Viewer input carries the reader principal in the ordinary durable Session log. No extra system-prompt section or tool schema is installed.

### KV-cache effect

A fork reuses its recorded prefix. A viewer model-route change uses the loop's ordinary logged request-series behavior; no private prompt is added by this package.

## Known Limitations and Deferred Work

- Relay OAuth providers, external database authority, public transport, hosting, deployment, and production accounts are external prerequisites, not delivered or verified here. No public share has been posted.
- Grants and child ownership are process-local. Restart and HMR require explicit new grants; there is no claim of cross-instance immediate revocation or durable Relay coordination.
- Bounded write means conversation prompt/cancel, not workspace file writes. All viewer tools, including shell and file tools, are denied. Already committed changes cannot be rolled back by revocation.
- The carrier handoff is not a public viewer join route, token exchange, Relay login, or separately deployed viewer site. Those require a real transport and authenticated identity issuer; an in-process loopback is not public-account acceptance. Published-artifact, assembled browser, complete GUI, and external deployment verification remain separate steps.
- Owner management records are Client-memory-only and are not recovered after page refresh or Client HMR. Keep the share ID: losing the record does not revoke Host grants. There is no share-list recovery UI; stopping through the Host management API or restarting the Host remains necessary if that record is lost.
- The viewer displays text from the current bounded follow window only. Earlier pagination, rich conversation rendering, viewer command controls, and public-carrier entry remain separate work.
