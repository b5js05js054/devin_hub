---
description: "保持当前数字 CUA API 的私有 Windows helper 适配。"
kind: "package-reference"
---

# Windows CUA helper

[English](README.md) | 中文

## 概述

原生源码适配自 DeepSeek Harness alpha.4 的 Windows helper。[upstream.json](upstream.json)记录固定源码输入及其哈希，[LICENSE.upstream](LICENSE.upstream)保留 MIT 声明。私有 `LegacyStdio` 适配器保留当前 [CUA 操作 API](../../cua/README.zh.md)，不引入上游较新的公共 API。

## 准备与生命周期

Helper 要求 Windows 10 build 19041 或更新版本。上游项目以 .NET Framework 4.8、C# 14 和固定版本的 NuGet 依赖为目标。编译源码要求预先安装兼容的 .NET SDK，不调用 SDK 安装器。提供方通过受管理的子进程服务以 `--legacy-stdio --config <limits>` 启动可执行文件；这是私有原生基础设施。

每个 agent（智能体）拥有一个进程。JSONL 请求 ID 关联唯一未完成操作；取消使用同一 ID，绝不分派替代动作。EOF 取消工作、释放连接输入并丢弃应用和快照引用。Host 宽限期结束后终止并等待受管理进程范围退出。无法停止的系统调用可能使动作结果不确定，不会自动重试或切换输入方式。

## 原生行为

应用选择只解析元数据，不启动应用。私有启动续接之前必须获得 Host 授权。已选择的进程保留可执行路径和启动时间身份；窗口 ID 映射到 helper 拥有的 HWND，并验证所属进程。UIA 快照把展示的数字编号映射到保留的原生元素，范围限定在已选窗口。原生窗口枚举当前会使已选应用内的全部快照失效；使用某窗口的编号前须重新读取它。

窗口截图使用 Windows Graphics Capture，返回 PNG 前验证尺寸和 DPI。Host 附件处理链提供最终截图尺寸和输入映射。原生 UIA 动作传播失败，不改用鼠标输入重试。坐标点击和拖拽使用定向窗口事件；悬停只有在前台和命中检查通过后才使用系统指针。文本输入和粘贴要求已授权窗口位于前台。剪贴板粘贴在分派后保留请求的数据。

## 已知限制与后续工作

- 应用级观察选择焦点窗口或唯一的所属窗口；窗口不明确时必须显式选择。未启动的目标要求绝对可执行路径；只有 AUMID 的未启动应用没有当前数字进程身份。不签发已保存的 Windows 许可。
- 适配环境未检测到 `dotnet` SDK。编译以及真实 UIA、截图、剪贴板、权限、会话锁定或设备输入行为均未验证。不接触硬件的进程 fixture（测试前置数据）不能证明这些能力。
- 签名原生分发、外部 MCP 客户端兼容性及完整平台矩阵均未验证。现有 Desktop Windows 工具保持独立且不变。
