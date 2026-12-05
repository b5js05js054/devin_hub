# Local ACP text assistant

English | [中文](README.zh.md)

Use a command-capable dsh profile to select a local assistant, review one request and reconnect to the same conversation. The included stdio peer records the last submitted text under an isolated dsh home. It requires Node.js and an installation with the ACP provider available to the profile resolver. The sample uses local text only.

## Start the profile

From the client repository root in PowerShell, set the absolute fixture path and a fresh home, then launch the Web composer.

```powershell
$env:DSH_HOME = Join-Path ([System.IO.Path]::GetTempPath()) ('acp-local-' + [guid]::NewGuid())
$env:DSH_TELEMETRY_DISABLED = '1'
$env:ACP_TEXT_FIXTURE = (Resolve-Path examples/acp-session/text-assistant.mjs).Path
pnpm dsh plugin --profile web add link:./packages/subagent/subagent-acp
pnpm dsh --profile web --patch examples/acp-session/provider.patch.yml
```

Open a local workspace and submit each command separately in its session composer. The first command selects the assistant. Keep the same home and parent session to resume after restarting dsh.

## Exchange text and review a request

1. Send `/review new`, then `/review send pears`. Use `/review status` to read `Assistant: pears`.
2. Send `/review send review sample`, then use `/review status` to read the complete tool request. Copy its approval ID. Submit `/review allow <id>` or `/review reject <id>`. Status shows the decision's result.
3. Send `/review disconnect` or use `/review cancel` during a pending turn. Reconnect with `/review resume`, send `/review send previous` and read status. The fixture returns `Assistant: pears`. Each review needs a fresh decision.

Only mount assistants you trust to run locally. The package reference lists accepted requests and describes the migration of unattended profiles. [Provider reference](../../packages/subagent/subagent-acp/README.md) · [ACP permissions](https://agentclientprotocol.com/protocol/tool-calls#requesting-permission) · [ACP sessions](https://agentclientprotocol.com/protocol/session-setup)
