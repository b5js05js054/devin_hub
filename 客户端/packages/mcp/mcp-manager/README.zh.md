---
description: "集中管理 MCP 生命周期、按 Agent 加载工具和显式授权。"
kind: "package-reference"
---

# @deepseek-ai/dsh-mcp-manager

[English](README.md) | 中文

## 使用本包

管理器拥有配置的 MCP 服务器字典及插件作用域注册。默认不配置任何服务器。原有独立 mcp-client 配置项和用户连接保持独立；本包不迁移或删除它们。只配置明确需要运行的服务器。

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

每个配置项默认启用并按需加载工具。可选连接器表单新建的服务器默认停用，直到用户明确启用。startupTimeoutMs 约束启动（默认 30000 毫秒）；探测预算和清理结果单独报告。探测连接并列出工具，但不注册模型工具。重启等待旧连接清理；无法确认关闭时拒绝创建替代连接。

## 授权与访问

OAuth 在用户明确请求 startAuthorization 之前保持被动。它需要 credentials、authorization 和 webServer 服务，拒绝同时配置 Authorization 标头，并将授权绑定到端点及客户端/权限设置。取消使用确切的尝试 id；已获准的凭据提交会完成。退出先关闭授权流程和传输，再删除本地授权；不向授权方撤权。保存的客户端注册会保留。管理 Remote 方法仅供宿主所有者使用。

## 扩展与生命周期

插件通过 mcpManager.register 注册唯一名称的服务器。撤回会重新协调服务器集合并关闭子插件。状态和授权视图不含访问令牌、刷新令牌、客户端密钥或 PKCE 校验值。配置修改先终止旧授权流程和探测，再替换实例。清理失败需要重启宿主，不重叠运行多个代际。

## 模型体验

按需配置提供 mcp__<server>__load_tools，并在已记录的系统提示词中列出经权限过滤的原始名称目录。加载器接受原始名称，只在结果完成后为确切的调用 Agent 准入工具。原有作用域限制和执行守卫仍然生效。eager 配置直接提供获准工具。只有已准入的工具模式消耗 token；服务器指令和目录变化会影响提示词缓存。管理操作本身不新增会话事件或模型文本。

## 已知限制与延期工作

真实第三方 OAuth 和厂商 CLI 账号需要用户凭据及外部验证。退出只删除本地授权，不撤销授权方的授权。自定义服务器持久化由可选连接器包负责；管理器本身不修改 profile 文件。
