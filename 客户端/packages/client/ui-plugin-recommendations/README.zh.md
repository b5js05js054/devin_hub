---
description: "显式启用 Host 列出的官方组合包。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-plugin-recommendations

[English](README.md) | 中文

## 使用本包

Host 注册 `enable_official_plugin` 操作类型，浏览器侧提供显式的启用插件控件。展示卡片不改变状态。点击后执行器读取当前目录，只安装 Host 提供的精确目标。文件已存在的组合包通过已有管理器启用。失败和结果未确认的操作与成功启用分开记录，需要重启的回执单独显示。

[Web Client 架构](../../../docs/subsystems/web-client.zh.md)说明插件与 slot 装配。

## 模型体验

读取或校验这些记录不发起模型请求，不增加工具或提示词段落，也不改变会话 KV Cache。额外模型工作必须由用户显式触发，并由其执行器负责。

## 已知限制与延期工作

所属装配必须挂载 Action Cards 和 Plugin Manager。即使其他调用者可以访问会话，也只有所有者能够修改 profile。本包不提供自动启用、任意安装 spec 或对先前已启用组合包的回滚。
