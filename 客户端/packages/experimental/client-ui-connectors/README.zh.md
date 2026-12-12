# @deepseek-ai/dsh-experimental-client-ui-connectors

[English](README.md) | 中文

## 使用此包

此可选实验插件为插件页添加“连接器”标签。需与 MCP 管理器一起显式加载其 Host 和 Client 入口；打开标签既不会安装所有连接器应用，也不会启动授权。新建的自定义 MCP 条目保存为禁用状态。安装、启用、重启、探测和账号授权均需用户显式操作。

## Remote 生命周期

Host 入口持有用于编辑 profile 自定义服务器的 `connectors` Remote。Client 入口依赖 `remote`、`slots`、`locale` 和 `remote.pluginManager`。它自行挂载生成的 `connectors` 与 `mcpManager` 贡献，再通过声明注入的子作用域使用两个命名空间。卸载时先停止页面观察，再依次撤下 `connectors` 和 `mcpManager`。中央 API Remote 装配不提供这两个命名空间。

自定义编辑使用当前 profile 的配置编辑器和字典修订号；过期编辑会被拒绝。MCP 运行连接、探测清理和 OAuth 凭据仍由 MCP 管理器及其提供方持有。账号授权使用独立的连接器账号界面。

## 模型体验

显示目录、读取配置和挂载 Remote 贡献均不增加模型输入、token 消耗或 KV Cache 变化。显式启用的连接器工具可能改变模型可用工具；具体影响由工具所属包说明。探测不会注册工具。

## 已知限制与后续工作

自定义服务器编辑要求恰好一个可编辑的 profile MCP 管理器以及配置编辑器。包含表达式或敏感字面量的条目不会暴露可编辑的原始配置。操作失败不代表已回滚；重试前应检查其当前状态。
