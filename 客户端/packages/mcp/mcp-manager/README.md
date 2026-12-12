---
description: "Central MCP lifecycle, per-Agent tool loading and explicit authorization."
kind: "package-reference"
---

# @deepseek-ai/dsh-mcp-manager

English | [中文](README.zh.md)

## Use this package

The manager owns a dictionary of configured MCP servers and effect-scoped plugin registrations. No servers are configured by default. Existing standalone mcp-client rows and operator connections remain independent; this package does not migrate or delete them. Configure only the servers you intend to run.

```yaml
- id: managed-mcp
  name: '@deepseek-ai/dsh-mcp-manager'
  config:
    servers:
      reports:
        transport: streamable-http
        url: https://example.com/mcp
        enabled: false
        toolLoading: on-demand
        oauth:
          credentialKey: mcp-client/reports
```

Each entry defaults to enabled and on-demand tool loading. The optional Connectors form creates entries disabled until explicitly enabled. Startup is bounded by startupTimeoutMs (30000 ms by default); probe budgets and cleanup outcomes are independent. A probe connects and lists without registering model tools. A restart waits for prior cleanup and refuses replacement after unconfirmed closure.

## Authorization and access

OAuth is passive until startAuthorization is explicitly requested. It requires the credentials, authorization and webServer services, rejects an Authorization header beside OAuth, and binds grants to the endpoint and configured client/scope. Cancellation uses the exact attempt id; an admitted credential commit completes. Sign-out closes consent and transport before deleting the local grant; issuer revocation is not performed. Saved client registration is retained. Management Remote methods require the Host owner.

## Extensions and lifecycle

Plugins register a uniquely named server through mcpManager.register. Its withdrawal reconciles the fleet and closes the child. Status and authorization views contain no access tokens, refresh tokens, client secrets or PKCE verifier. Configuration changes retire old consent and probes before replacing instances. A cleanup failure requires a Host restart rather than overlapping generations.

## Model Experience

On-demand entries expose mcp__<server>__load_tools plus a permission-filtered raw-name catalog in the logged system prompt. The loader accepts raw names and admits tools only for the exact calling Agent after result finalization. Original scope restrictions and execution guards still apply. Eager entries expose permitted tools immediately. Tool schemas consume tokens only when admitted; server instructions and catalogs affect the prompt cache when their contents change. Management operations themselves add no Session events or model text.

## Known Limitations and Deferred Work

Third-party OAuth and vendor CLI accounts need user credentials and external verification. Sign-out deletes only the local grant and does not revoke the issuer's authorization. Custom-server persistence is owned by the optional Connectors package; the manager itself changes no profile files.
