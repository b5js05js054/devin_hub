---
description: "Continues ordinary Sessions interrupted by a Host restart. The installation ships this bundle switched off."
kind: "package-bundle"
---

# @deepseek-ai/dsh-session-auto-resume

English | [中文](README.zh.md)

## Summary

Continues ordinary Sessions interrupted by a Host restart. The installation ships this bundle switched off.

<a id="use-this-package"></a>
## Use this package

Open **Plugins → More → Experimental plugins** and turn on **Session auto-resume**. Tracking begins with Turns opened while the bundle is active. The recovery card asks for a decision after a short-lived run. Turn the bundle off to stop tracking and hide the card. The community package `@turtle1999/session-auto-resume` uses the same storage domain and must be off before this bundle is enabled. [Host settings](../api-session-auto-resume/README.md) · [Recovery card](../client-ui-session-auto-resume/README.md)

<a id="model-experience"></a>
## Model Experience

### Restart continuation

#### What the model sees

The `session-auto-resume` source identifies the continuation message delivered for an interrupted Session.

#### Token effect

The new Turn uses the retained input and one short continuation message.

#### KV Cache effect

The Session uses its original provider and ordinary request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Candidates are ordinary Sessions with an open or interrupted Turn, including cancellation by disposal. A crash before the marker lands can require manual continuation.
