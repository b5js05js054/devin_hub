---
description: "Restores interrupted Sessions through the Session controller and reports recovery progress to the Host owner."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-api-session-auto-resume

English | [中文](README.zh.md)

## Summary

Restores interrupted Sessions through the Session controller and reports recovery progress to the Host owner.

<a id="use-this-package"></a>
## Use this package

The optional bundle mounts the `session-auto-resume` row. Its profile settings are `policy` (`resume`), `unsettledPolicy` (`ask`), `settleMs` (60000), `concurrency` (2), and `selectionLimit` (10). Policies accept `resume`, `ask`, or `off`. The Host stores pending markers and earlier reports in `session_auto_resume`. Before sending a continuation, it rechecks the latest Turn and yields to any work already started by the user. [Bundle](../session-auto-resume/README.md)

<a id="model-experience"></a>
## Model Experience

### Continuation message

#### What the model sees

The `user/message` event records one `session-auto-resume` message directing the model to review prior work and check interrupted calls before retrying.

#### Token effect

The new Turn uses the retained context plus the continuation message.

#### KV Cache effect

The extra Turn uses ordinary Session request assembly and follows its existing cache behavior.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Recovery uses the original workspace and provider. A writer held elsewhere retains its marker. The card warns when a queued continuation could not be acknowledged by Session persistence.
