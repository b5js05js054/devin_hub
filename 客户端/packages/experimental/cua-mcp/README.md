---
description: "Standalone Computer Use MCP stdio profile without a model or Web application."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-mcp

English | [中文](README.zh.md)

## Summary

The `cua-mcp` profile exposes Computer Use tools over stdio. It has no model adapter, model turn, base bundle or Web server. One connection owns one Agent, its application grants, native helper and retained program environment. The only supported application launch is `dsh --profile cua-mcp`; this package adds no Node launcher or package bin.

## Use this package

The dsh installation carries this optional bundle but hides it from default plugin discovery with `dsh.bundle.listedByDefault: false`. Explicit selection or a profile dependency makes it visible for management; this visibility rule does not enable it. Select the bundle only for a standalone `cua-mcp` profile and set an absolute `workspace` in its profile patch. The provider rows use an explicit `screenshotTarget` because screenshots cannot infer a model route here. Platform providers are optional and disabled unless `DSH_CUA_NATIVE=1`; enabling the standalone profile does not activate them in any other profile or replace Desktop Windows tools.

Call `cua_get_api_reference` before writing a program. `cua_run_code` evaluates TypeScript with the global `cua` object. Top-level app and window objects remain live across calls on the same connection; they are not serialized and are not durable across resets, interruption or process restart. Calls execute sequentially. `maxCodeBytes` bounds submitted UTF-8 code; `maxResultBytes` bounds complete returned text, images and metadata; `maxInputBytes` bounds the stdio receive buffer. `cua_reset` cancels running and already queued programs, waits for them to settle and discards retained variables; later calls wait for reset to finish. It does not close desktop applications or erase task grants. After runtime state loss, a subsequent program result includes recovery guidance; cancelled queued programs do not consume that notice.

`consent: elicit` forwards the exact application's approval request to a supporting MCP client. Decline or cancellation denies access; a client without elicitation cannot approve. Explicit `consent: allow` grants application access for this connection only. Neither mode grants operating-system access or overrides native refusals. File effects still follow the selected sandbox policy. Program-level sandbox escalation is not exposed.

Native permission denial, cancellation and uncertain action outcomes propagate without replay or input-route fallback. A cancelled or failed input may already have taken effect. Observe fresh state before deciding on further input. Stdout carries only MCP JSON-RPC; startup errors use stderr and bounded profile shutdown.

## Model Experience

### External MCP tools

#### What the model sees

An external client sees the API reference, program execution and reset tools. Program logs, explicit JSON results and screenshots become MCP content. No model request is made by this profile.

#### Token effect

The external client controls model input. Returned text and images can add tokens there; retained JavaScript objects do not themselves become prompt content.

#### KV Cache effect

This profile has no model KV Cache. The external client owns its own history and caching.

## Known Limitations and Deferred Work

- Only retained TypeScript REPL and scoped-REPL runtime formats are admitted. Function-body and VM-script formats fail explicitly rather than silently losing retained objects. The default scoped REPL supports explicit `return`; legacy REPL uses a final expression.
- CUA dispatches traverse the tool pipeline and emit observable `tools/result` outcomes, but this profile does not persist a Session transcript or invent model turn/step events. External clients own their transcript.
- Elicitation uses the SDK’s 2025 push-style form support. Clients without it cannot approve; newer clients requiring multi-round-trip approval are not supported and fail closed without re-executing a program.
- Loader and real localhost SDK transport tests use hardware-only helper fixtures. Actual Windows device operations, external MCP client interoperability, packaged CLI profile launch and the complete platform matrix are not established by those tests.
- The environment has no detected `dotnet` SDK; C# compilation and signed helper distribution remain unverified. No system-level SDK is installed and no user desktop is manipulated by the test fixtures.
