---
description: "Share one conversation and receive text from a browser paired by its owner."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-paired-client

English | [中文](README.zh.md)

## Summary

Pair a second browser with one Web conversation. The owner grants chat viewing and text input separately and controls when the conversation sends a message.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="use-this-package"></a>
## Use this package

Enable this optional bundle in the Web profile and open a conversation. Select **Pair a browser → Create invitation** in its header. Send the invitation privately. On the second browser choose **Connect this browser**. Compare the connection code on both screens before granting either permission.

- **Share chat text** displays current user and assistant messages from the selected conversation. The guest receives changes as they reach the Session.
- **Accept text input** lets the guest submit one plain-text item at a time. In the owner tab that granted input, an empty conversation draft receives the text automatically. An existing draft, attachment or pending submission preserves the guest text for review. Use **Put in conversation draft** or **Discard text** in the pairing dialog. The owner uses the ordinary **Send message** action.
- Clear either permission to withdraw it, or choose **Revoke pairing** to end both. Disconnecting clears access and pending guest text. Choose **Reconnect**, compare the new code and grant the desired permissions again. Text already delivered to an owner draft stays there.

<a id="understand-the-implementation"></a>
## Understand the implementation

The authenticated session-header control uses the existing owner-only Connection API. One single-use 256-bit invite is valid for five minutes. It travels in a URL fragment which the guest removes on load. A connected guest holds a distinct non-owner Peer, one session and a rotating resume credential in page memory. The Host retains credential digests. A grant lasts 30 minutes from its first connection. Reloading the guest page requires a fresh invitation. Revocation, expiry, plugin unload and Host restart invalidate outstanding credentials.

The guest protocol carries selected conversation text, rights, connection state and explicit text submissions. Snapshot selection excludes tool results, reasoning, attachments, control events, subagent Sessions and fork-inherited events. Each snapshot shows up to 80 recent text rows, 8,192 UTF-16 code units per row and 49,152 in total. Each submission fits in 8 KiB of UTF-8. The guest page uses application-independent system colors and provides system, light and dark appearance settings.

<a id="further-exploration"></a>
## Further Exploration

- [Pairing controls](src/client/owner.tsx)
- [Host grant lifetime](src/pairings.ts)
- [Two-browser Web acceptance](../../../apps/web/tests/paired-client/two-browsers.e2e.ts)

<a id="model-experience"></a>
## Model Experience

None, as pairing copies text into an unsent draft. The owner decides when to send it through the ordinary conversation composer.

#### KV Cache effect

Pairing adds no tokens to the model context. Sending a reviewed draft has the ordinary conversation cache behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Use loopback HTTP for two browser contexts on one machine. On separate devices, both browsers need a reachable trusted HTTPS listener, matching origin and WebSocket upgrade support. The Host must terminate TLS, including when a proxy forwards the connection. A publicly reachable relay needs an operator-provided HTTPS/WSS endpoint, trusted authority, routing and certificates. The loopback scenario exercises the same guest protocol.
- Secure delivery of the invite and comparison of the fresh connection code establish which browser the owner admits. A recipient can retain text already displayed.

<a id="dev-note"></a>
### Dev Note

The acceptance profile uses two fresh Chromium contexts, isolated temporary storage, local replay and a mobile guest viewport. The guest can reconnect with its in-memory credential only while the page remains open.
