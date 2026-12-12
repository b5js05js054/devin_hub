---
description: "Optional Statistics view over existing turn and step events."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-stats

English | [中文](README.zh.md)

## Summary

Adds an optional Statistics tab beside the existing Conversation views. Turn rows expand into steps with context/output tokens, cache hit rate, first-token latency, model and tool durations, output speed, and elapsed time. It reads existing Session events; it adds no model call or tool.

## Use this package

Explicitly add this experimental package to a Client composition that provides `slots`, `sessions`, `uiConversation`, and `locale`. It is not part of the default Web bundle. There are no configuration fields.

```yaml
- name: '@deepseek-ai/dsh-experimental-client-ui-stats'
```

The table covers the currently loaded event window. Expanding a turn never requests history; the earlier-history button uses the existing Session paging operation. Loading, empty, and failed-open states use localized feedback. Container queries turn table rows into labelled cards on narrow panels; the disclosure remains a keyboard-operable button with `aria-expanded`.

## Measurements

Context is uncached input + cache-read + cache-write tokens. Cache hit rate is cache-read / context, weighted by prompt tokens across a turn. Turn context shows the latest measured step; output and measured durations sum the steps. First-token latency uses the first nonempty text, reasoning, or tool delta, including packed records embedded in a durable Assistant message. Model duration is step start to settled response; output speed is output tokens divided by the time from first token to that response.

Tool time sums paired top-level call durations. Parallel spans count once in the internal tool-wall measurement. Missing start evidence, absent usage, incomplete call pairs, and zero decode intervals display an unknown value instead of inventing measurements. An interrupted turn closes the running indicator without inventing an absent step end.

One Conversation Definition folds each step incrementally. A Session-owned target builder aggregates changed turns; no renderer scans raw history and no packed stream is expanded. Dictionary, definition, view, and slot registrations leave with the plugin fiber. Existing Chat, relay routing, expert orchestration, model selection, and budgets are not modified.

## Model Experience

None. This plugin observes existing events and contributes no tool, prompt section, model request, token consumption, or persistent Session event.

#### KV Cache effect

None; it never changes a prompt or constructs a provider request.

## Known Limitations and Deferred Work

- Statistics cover the loaded window, not whole-session totals. History unavailable to the Client cannot be inferred.
- Inner Code-Mode dispatches are not added to top-level tool time because that would double-count the parent runner.
- Failed history paging follows the Session Controller's error reporting; this plugin cannot recover missing timestamps or usage.
- The package does not mount itself in a default profile. Shared build and profile registration belong to the composing application.

## Further Exploration

See [Conversation definitions](../../../docs/subsystems/conversation.md), [Trajectory](../../client/ui-trajectory/README.md), and [Session Controller](../../api/session-controller/README.md).
