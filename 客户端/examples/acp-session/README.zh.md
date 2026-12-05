# 本地 ACP 文本助手

[English](README.md) | 中文

用支持人工命令的 dsh profile 选择本地助手，审阅一次请求，并重新连接到同一对话。附带的 stdio 服务把用户最近提交的文本保存在独立的 dsh 主目录。请准备 Node.js，并确认 profile 能解析 ACP 提供方包。示例仅使用本地文本。

## 启动 profile

在客户端仓库根目录打开 PowerShell，设置夹具的绝对路径和新的主目录，然后启动 Web 对话界面。

```powershell
$env:DSH_HOME = Join-Path ([System.IO.Path]::GetTempPath()) ('acp-local-' + [guid]::NewGuid())
$env:DSH_TELEMETRY_DISABLED = '1'
$env:ACP_TEXT_FIXTURE = (Resolve-Path examples/acp-session/text-assistant.mjs).Path
pnpm dsh plugin --profile web add link:./packages/subagent/subagent-acp
pnpm dsh --profile web --patch examples/acp-session/provider.patch.yml
```

打开本地工作区，在会话输入框逐条提交命令。第一条命令选择助手。重启 dsh 后，使用同一主目录和父会话即可恢复对话。

## 发送文本并审阅一次申请

1. 发送 `/review new`，再发送 `/review send pears`。用 `/review status` 查看 `Assistant: pears`。
2. 发送 `/review send review sample`，用 `/review status` 查看完整工具申请。复制批准 ID，提交 `/review allow <id>` 或 `/review reject <id>`。再次查看状态即可看到处理结果。
3. 发送 `/review disconnect`，也可以在有待处理消息时使用 `/review cancel`。用 `/review resume` 重新连接，发送 `/review send previous` 后查看状态。夹具返回 `Assistant: pears`。每次审阅都需要单独确认。

只挂载本人信任的本地助手。包文档列有可批准的请求和无人值守 profile 的迁移方法。[提供方参考](../../packages/subagent/subagent-acp/README.zh.md) · [ACP 权限](https://agentclientprotocol.com/protocol/tool-calls#requesting-permission) · [ACP 会话](https://agentclientprotocol.com/protocol/session-setup)
