---
description: "Fork the current conversation into an independent sidebar Session."
kind: "package-reference"
---

# Side conversations

English | [中文](README.zh.md)

## Use

This experimental plugin is opt-in. Enable its Host and Client entries together, then enter `/side` in an ordinary conversation after a turn has started. The new conversation opens in the right sidebar with its own draft, Composer, tools, model selection, and cancellation. Closing a tab releases only the browser reference; it never deletes the conversation or cancels its Agent. Reopen it from the source Session information panel.

## Fork semantics

The Host captures the latest current Session event prefix, including a running turn, and adds the normal fork closers. It records `origin: side`, source lineage, Workspace membership, and the source preset. Both inherited pending-input lists are cleared before preset setup. Source input and running work remain unchanged. Subagents and side conversations cannot start another side conversation; this is enforced by the Host operation, not only command visibility.

The source list comes from the `sideConversations` projection. Fork-inherited list records never make another Session list the source’s side conversations. The sidebar retains the child through the standard Session resource lifecycle and reuses the public `conversation.content` Factory in embedded mode.

While its resource is retained, the tab requests the `conversation` facet and folds the child's loaded inherited history through the shared Conversation binding. The inherited divider stays visible; Chat offers no older-history control while rows are withheld. Cancellation unfolds synchronously before releasing this resource, so a child also open in the main area resumes its complete loaded history. Closing and reopening the tab folds it again. The policy changes browser presentation only, not the child's model history.

## Model Experience

### Independent side turn

#### What the model sees

The child receives the source conversation history up to the fork point and only new input addressed to the child. `/side` itself is a client action and does not reach the model.

#### Token effect

Forking alone makes no model request. Sending a side message incurs normal conversation costs through the existing Agent loop and configured model route.

#### KV Cache effect

The child keeps the inherited logged history. Provider cache reuse follows the configured model adapter; this plugin makes no cache guarantee.

## Known Limitations and Deferred Work

- A source must contain a started turn and a writable Session must remain available to record its child list.
- A Workspace attachment failure after publication reports the new child identity; the committed conversation is retained rather than deleted or silently retried.
- Root dependency maps, generated Remote artifacts, and optional profile composition are owned by the application assembly.
