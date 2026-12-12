---
description: "在 Creator 输出可以安装为插件前进行校验。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-creation-recommendations

[English](README.md) | 中文

## 使用本包

浏览器为已准入的 `create_personalized_page` 卡片提供显式 Create、Undo 和 Restore 控件。已准入的 `create` 操作通过配置的 `provider`（默认 `spawn`）启动一次受管的外部 Creator，并要求单次执行。只有提供方支持独立 preset 选择时才传入 `agentPreset`（默认 `cordis`）；SDK 提供方使用自身配置的 profile。Host 保留包名和 profile 下的输出目录；提案本身不运行代码。输出校验通过后才使用 Plugin Manager 安装，只有变更结果和已安装、已启用的 profile 包回读均确认时才记录 `installed`。Undo 删除真实依赖；Restore 重新校验并安装保留目录，不再次请求 Creator。生效仍可能需要重启。

校验器要求保留的包名、已构建的 JavaScript 导出、只插入本包唯一命名行的普通 patch，以及保持在包内的可移植链接。声明客户端的包还必须有已构建的 client 导出。校验不加载或执行包。

[Web Client 架构](../../../docs/subsystems/web-client.zh.md)说明插件与 slot 装配。

## 模型体验

展示提案和校验输出不发起模型请求，也不向父会话增加工具或提示词段落。显式创建委派一个独立任务，其模型和 token 开销属于配置的 Creator；任务提示包含提案、所选位置和保留的输出标识。Undo 和 Restore 不发起模型请求。

## 已知限制与延期工作

本包不提供 Creator 提供方。随附的进程内 `spawn` 提供方支持可继续执行，不能满足本消费者的单次执行要求，必须显式配置兼容的外部提供方。不支持所需能力时操作失败，不切换提供方。输出校验不是安全沙箱：安装生成代码属于可信所有者操作。Restore 需要保留目录，该目录不会自动删除。运行中的任务只在当前进程内受管，中断的生成不会自动恢复。
