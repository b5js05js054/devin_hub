---
description: "Displays pending recovery decisions and restart reports in Web and Desktop."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-session-auto-resume

English | [中文](README.zh.md)

## Summary

Displays pending recovery decisions and restart reports in Web and Desktop.

<a id="use-this-package"></a>
## Use this package

The card appears in the upper-right when the connected Host has candidates or reports. Choose Sessions to continue or close a settled report. Select a Session title to open the conversation. [Bundle](../session-auto-resume/README.md)

<a id="model-experience"></a>
## Model Experience

### Recovery decision

#### What the model sees

The card passes the user’s choice to `sessionAutoResume/decide`. A continuation uses the message documented by the Host service.

#### Token effect

Reading or closing a report adds zero tokens. Continuing a Session starts its next Turn.

#### KV Cache effect

Reading the card makes no model requests. Continuation uses ordinary request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The card follows the connected Host. It reconnects after a stream ends and waits for the Host view to update after a decision.
