---
description: "User-operated local MCP connections, authorization and prompt review in Web Settings."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-mcp

English | [中文](README.zh.md)

## Summary

The Host owner can connect one local MCP server from **Settings → MCP connections**. The Host stores the server URL and public client ID across restarts. Each startup waits for a new Connect action.

## Use this package

1. Enter the server URL using a literal loopback address such as `http://127.0.0.1:8000/mcp`. For OAuth, enter a registered public client ID. Leave it empty for anonymous access.
2. Choose **Connect**. For OAuth, choose **Open authorization page** and complete the issuer's consent flow. The issuer must serve its metadata and endpoints on the same origin and accept an ephemeral loopback redirect URI. The Host credential provider stores the tokens.
3. Choose **List templates**, select a template, fill its arguments and choose **Preview**. Review the remote text, choose an open conversation, and choose **Add to conversation**. A changed catalog or a new connection requires a fresh preview.
4. To share a root, select an existing Host workspace and choose **Share selected root**. **Stop sharing root** withdraws the declaration. For a server question, review the fields and send, decline or cancel the answer.
5. A server advertising resource subscriptions lets you subscribe to one listed URI and see its update count. A server advertising tasks under revision `2025-11-25` lets you list tasks and cancel a listed working task when it also advertises cancellation.

**Disconnect** preserves the saved grant. **Revoke access** also removes the local grant and reports if the issuer could not confirm revocation. Pending forms, roots, subscriptions and previews expire with their connection.

## Understand the implementation

The browser contribution provides the `settings.section` entry `mcp`. It reads the `mcpConnections` Remote namespace while the section is visible. The Host validates each operation against the caller and connection generation. Confirmation consumes one Host preview and passes its text to the selected Session's ordinary prompt method. [Host connection lifecycle](../../mcp/mcp-client/README.md#operator-connections)

## Model Experience

### Confirmed prompt template

#### What the model sees

After confirmation, the selected Session receives one user message containing the preview, its endpoint and template name. Remote roles appear as literal labels such as `[assistant]` in the message. The Session log records the admitted text for replay.

#### Token effect

Only the confirmed message contributes context tokens. Browsing the catalog, authorization, form answers and subscription changes stay in the settings exchange.

#### KV Cache effect

The confirmed message appends to the existing conversation prefix.

## Known Limitations and Deferred Work

- The connection accepts loopback HTTP(S) endpoints and one active subscription. Previews support text messages up to 64 KiB. The form handler supports bounded scalar fields and declines unsupported schemas.
- Redirects to other origins, URL elicitation and model sampling are outside the supported protocol operations.
