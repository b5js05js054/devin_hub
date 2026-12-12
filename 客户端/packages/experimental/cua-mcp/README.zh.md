---
description: "不含模型或 Web 应用的独立 Computer Use MCP stdio profile。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-mcp

[English](README.md) | 中文

## 概述

`cua-mcp` profile 通过 stdio 提供 Computer Use 工具。它不包含模型适配器、模型轮次、base bundle 或 Web 服务器。每个连接拥有一个 agent（智能体）及其应用许可、原生 helper 和保留状态的程序环境。唯一受支持的应用启动方式是 `dsh --profile cua-mcp`；本包不增加 Node 启动器或包 bin。

## 使用本包

dsh 安装随附本可选组合包，但通过 `dsh.bundle.listedByDefault: false` 将其从默认插件发现列表中隐藏。显式选择或声明为 profile 依赖后，它才会显示以供管理；此可见性规则不会启用它。只为独立的 `cua-mcp` profile 选择本组合包，并在 profile 补丁里为 `workspace` 设置绝对路径。提供方条目使用显式 `screenshotTarget`，因为这里的截图无法推导模型路由。平台提供方是可选依赖，未设置 `DSH_CUA_NATIVE=1` 时保持禁用；启用独立 profile 不会在其他 profile 激活它们，也不替换 Desktop Windows 工具。

编写程序前先调用 `cua_get_api_reference`。`cua_run_code` 使用全局 `cua` 对象执行 TypeScript。同一连接的多次调用之间，顶层应用和窗口对象保持存活；它们不被序列化，也不会跨重置、中断或进程重启持久保存。调用顺序执行。`maxCodeBytes` 限制提交程序的 UTF-8 字节数，`maxResultBytes` 限制完整返回文本、图片和元数据，`maxInputBytes` 限制 stdio 接收缓冲区。`cua_reset` 取消正在运行及已排队的程序，等待这些程序结束后清空变量；后续调用等待重置完成，但重置不关闭桌面应用，也不删除任务许可。运行时丢失保留状态后，后续程序的结果会包含恢复提示；已取消的排队程序不会消耗此提示。

`consent: elicit` 把目标应用的授权请求转发给支持此能力的 MCP 客户端。拒绝或取消都会拒绝访问；没有 elicitation 能力的客户端无法批准。显式设置 `consent: allow` 只为当前连接授予应用访问权。两种模式均不授予操作系统权限，也不覆盖原生拒绝。文件效果仍遵循选定的沙箱策略，不提供程序级沙箱提权。

原生权限拒绝、取消和不确定动作结果直接传播，不重放，也不回退到其他输入方式。取消或失败的输入可能已经生效。决定后续输入之前，先观察新状态。Stdout 只承载 MCP JSON-RPC；启动错误写入 stderr，并通过有界 profile 关闭流程退出。

## 模型体验

### 外部 MCP 工具

#### 模型可见内容

外部客户端可见 API 参考、程序执行和重置工具。程序日志、显式 JSON 结果和截图成为 MCP 内容。本 profile 不发出模型请求。

#### Token 影响

外部客户端控制模型输入。返回文本和图片可能在那里增加 token；保留的 JavaScript 对象本身不成为提示词内容。

#### KV Cache 影响

本 profile 没有模型 KV Cache。外部客户端负责自身的历史和缓存。

## 已知限制与后续工作

- 只接纳保留状态的 TypeScript REPL 和 scoped-REPL 运行时格式。函数体和 VM-script 格式会显式失败，不会静默丢失保留对象。默认 scoped REPL 支持显式 `return`；旧版 REPL 使用末尾表达式。
- CUA 分派经过工具执行链，并发出可观察的 `tools/result` 结果，但本 profile 不持久保存 Session transcript（文本记录），也不伪造模型轮次或步骤事件。外部客户端负责自身的 transcript。
- Elicitation 使用 SDK 的 2025 推送式表单支持。不支持该能力的客户端无法批准；要求多轮往返批准的新客户端尚不受支持，会安全拒绝且不重新执行程序。
- Loader 和真实本机 SDK 传输测试使用只替代硬件的 helper fixture（测试前置数据）。这些测试不能证明真实 Windows 设备操作、外部 MCP 客户端互通、打包 CLI profile 启动或完整平台矩阵。
- 当前环境未检测到 `dotnet` SDK；C# 编译和签名 helper 分发均未验证。测试不安装系统级 SDK，也不操作用户桌面。
