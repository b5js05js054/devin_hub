---
description: "可选的本地 Desktop 原生只读 Office 预览。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-office-frame-forwarding

[English](README.md) | 中文

## 概述

[可选 bundle](../office-frame-forwarding-bundle/README.zh.md)挂载 Host `officePreview` 服务及其 Client 呈现，且不进入已交付默认组合。原生注册要求 Desktop 帧转发 Client，以及 `officeKit.discoverRuntime()` 报告原生预览支持的本地 Host 运行时。能力发现不会安装、下载或打开引擎。

每个 Office 执行器都在检查文件、文档或原生运行时状态前拒绝非 owner 的 Remote 调用；没有 invocation 的可信进程内调用仍受支持。Host 通过既有文件系统提供者授权显式 Session 文件路径，读取有界普通文件快照，且只通过公共 `ctx.officeKit.openDocument` 打开 DOCX/XLSX/PPTX。它强制只读引擎，将公开命令限制为选择/导航/复制，拒绝字符及内容输入，不暴露保存或快照操作。每个标签页实例和来源版本拥有自己的文档及通道。操作按视图串行，不同视图独立。释放幂等、孤立文档会过期，dispose 等待晚到打开结果清理。

Client 保留上游选区、缩放、页面几何、工作表/幻灯片导航、视口世代、纹理额度恢复、静态页面预览及幻灯片演示机制。所有可见控件使用 locale 字典。原生打开、引擎事件、渲染、传输或视频失败会向预览所有者报告不可用，后者保留既有 PDF 或电子表格/表格回退。普通 Web 及远程/非本地文件不获得原生预览。

资源、操作、帧、重连、页面预览、渲染后端及孤立保留上限由 Config 声明。原生绘制要求 Ganesh 或 Graphite。[Desktop 集成](../office-frame-forwarding-bundle/desktop-integration.md)记录准确的 main/preload/Host 和预览所有者 hooks。

## 模型体验

无，原生预览只改变呈现，不创建模型提示词、工具或 Session 事件。

#### KV Cache 影响

无；不修改模型请求或保留前缀。

## 已知限制与延后工作

- 要求 Kit 0.2.4 `/editor`、支持预览的原生引擎、兼容 Desktop receiver/hop/ingress，以及本地文件系统授权。
- 真实 Office 选区对齐、缩放/页面/工作表时序、剪贴板、动画、全屏、适配器丢失和 GPU 清理需要授权的原生设备验收；fake 引擎/纹理测试不构成此证据。
- 明确不支持 Office 编辑和保存；引擎保真度及隐藏批注遵循 Kit 行为。
