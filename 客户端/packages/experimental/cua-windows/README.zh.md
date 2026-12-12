---
description: "面向当前 CUA 对象 API 的可选 Windows C# 提供方。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-windows

[English](README.md) | 中文

## 概述

本可选提供方通过共享的 [CUA 执行器](../cua/README.zh.md)提供 Windows 应用发现、权限状态、UI Automation 观察、窗口截图和输入。它不替换 Desktop 内置 Windows 插件及其工具。

## 使用本包

只在显式选择的组合中挂载本提供方。[CUA bundle](../cua-bundle/README.zh.md)默认禁用两个原生提供方；只启用目标平台对应的提供方。`helperPath` 是绝对可执行文件覆盖路径。本包的 C# helper 是私有进程基础设施，不是独立的 Node 应用启动器。载荷查找要求 `native/bin/win-<arch>/dsh-cua-windows.exe` 或显式覆盖路径，绝不启动编译器或安装 SDK。请使用已安装且兼容的 .NET SDK 和固定版本 NuGet 依赖单独编译私有源码，把完整 publish 输出放在该可执行文件旁边。缺少载荷时以 `NATIVE_PAYLOAD_MISSING` 失败。`pollIntervalMs` 控制原生就绪轮询。

每个 agent（智能体）拥有一个 helper 连接及其选择的应用、快照和窗口对象。观察或输入之前必须通过应用授权。原生权限拒绝、取消和结果不确定均停止当前操作，不重放，也不切换备用输入方式。判断后续是否适合输入之前，先读取新状态。

## 模型体验

### 原生应用操作

#### 模型可见内容

提供方注册共享的 `cua` 工具和 Windows 操作指引。动作只报告分派，不代表应用操作成功；通过新观察验证效果。

#### Token 影响

辅助功能文本和接纳的截图增加输入。保留的应用对象本身不增加提示词文本。

#### KV Cache 影响

调用追加结果。启用本提供方会改变工具和指引前缀。

## 已知限制与后续工作

- 当前 CUA API 使用数字进程和窗口标识。Windows 专用适配保持私有；上游现代应用标识不构成本包新增的公共 API。原生窗口枚举当前会使该应用的全部快照失效，因此读取其他窗口后，重新使用先前窗口的元素编号前须刷新该窗口。
- 剪贴板粘贴在分派后保留请求的数据，不恢复原剪贴板。Windows 文本输入和粘贴要求已授权窗口位于前台，不会隐式激活它。
- 真实 Windows 桌面、应用权限级别、剪贴板行为、渲染和输入投递需要设备验证。进程 fixture（测试前置数据）只替代硬件，不能证明设备支持。测试期间不操作用户窗口或桌面。
- 当前环境未检测到 `dotnet` SDK。C# 编译、签名二进制分发、外部 MCP 客户端以及 Windows/macOS/Linux 平台矩阵均未验证。本包测试不安装系统 SDK。
