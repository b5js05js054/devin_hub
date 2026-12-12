---
description: "共享纹理服务定义及 Desktop 渲染器桥。"
kind: "package-reference"
---

# @deepseek-ai/dsh-shared-texture

[English](README.md) | 中文

## 概述

Desktop 暴露 `desktopTextureTransport` 时，可选 Host 插件提供独占 `ctx.sharedTexture.claim()`。此实验包拥有提供者、能力校验、原生 hop 及独占声明生命周期；正式应用仅拥有通用进程传输，不导入实验服务。没有描述符时，插件不提供 Host 服务。Client 入口仅在存在 `dshDesktop.textures` 时提供 preload 桥。普通 Web 文档不暴露共享纹理服务。

已交付租约借用一个 VideoFrame。消费者在已提交的 GPU 工作完成后释放它；交付失败及失效不代表成功释放。显式释放或调用方作用域 dispose（资源释放）会取消待完成的独占声明操作，拒绝迟到回复，并只关闭一次所属原生连接。传输断开会使提供者失效；卸载提供者会移除其监听器，但不关闭应用拥有的传输，因此重载可以复用仍存活的传输。生产者原生句柄和凭据绝不进入 Client 请求。

能力回复跨越私有进程 IPC，在此包中校验。提供者只向调用方报告主进程的支持状态和原因，不暴露 PID、插件路径或 ingress。支持状态为 true 的回复必须具有正整数 PID、绝对插件路径及非空 ingress 端点。首次 `nativeSink` 调用仅加载该回复指定的插件，并在并发请求间共享连接；原生连接丢失或主进程描述符变化会使缓存 sink 失效。适配器发现使用主进程的 Windows 控制，不打开原生 hop。不支持状态的回复绝不加载插件或创建 sink。

显式启用的 [Office bundle](../office-frame-forwarding-bundle/README.zh.md) 将此 Client 桥与[帧转发](../frame-forwarding/README.zh.md)组合。[Desktop 集成](../office-frame-forwarding-bundle/desktop-integration.md)定义 shell hooks 及打包要求。

## 模型体验

无，原生预览只改变呈现，不创建模型提示词、工具或 Session 事件。

#### KV Cache 影响

无；不修改模型请求或保留前缀。

## 已知限制与延后工作

- 当前 Desktop 传输报告 `supported: false`，原因为 `native-payload-unavailable`。尚未交付匹配的 hop/ingress 或已构建的接收器载荷；此提供者不启用原生预览，也不使用 JavaScript sink 替代。既有 PDF/表格预览继续作为回退。
- fake 纹理测试不验证 GPU 同步、适配器身份、设备丢失或原生帧导入。
