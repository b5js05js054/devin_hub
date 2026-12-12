# @deepseek-ai/cordis-plugin-im-core

[English](README.md) | 中文

这是所提供 alpha.4 源码中的固定 IM 运行时。默认导出 `Satori`，即 Cordis 的 `satori` 服务；它不是 DSH 业务包。原有包版本和 MIT 许可保持不变。[IM manifest（元数据清单）](../README.md) 负责记录固定源与本地差异。

## 公共 API

包入口保留 `Bot`、`Adapter`、`Session`、`Target`、`InboundMessage`、`MembersPage`、`MessageStream`、`RenderReport`、`PlatformError`、`createResourceFetcher` 与元素词汇。`./testing` 和 `./src/testing.ts` 提供离线 `FakeAdapter` 及参考模式。

流水线依次规范化内容、选择渲染模式、准备资源、序列化载荷，再通过适配器发布。`PlatformError.published` 保留不确定结果；发布结果未知时不能当作可安全重发。提供资源策略时，资源获取受字节数、重定向、超时和取消限制。

## 组合与归属

在适配器之前加载 `Satori`；GFM 内容需另外加载 markdown 插件。基于 HTTP 的资源需要 HTTP 服务。传输确认前必须等待 `satori/receive` 事件处理完成；`send` 报告 `(bot, result)`。通过所属 fiber 注册的贡献随该 fiber 的 dispose（资源释放）撤回。

此副本面向客户端的 Cordis rc7 API。`Session.app` 指向根上下文，而不是接收消息的子上下文。导入包不会登录账号、扫码或发送消息；只有显式挂载适配器才会启动其配置的连接。
