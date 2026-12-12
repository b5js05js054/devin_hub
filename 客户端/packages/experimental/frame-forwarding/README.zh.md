---
description: "基于 Desktop 共享纹理的有界原生通道。"
kind: "package-reference"
---

# @deepseek-ai/dsh-frame-forwarding

[English](README.md) | 中文

## 概述

此可选 Host/Client 插件拥有受信任原生生产者与 Desktop 文档之间的通道。通道返回仅限 Host 的不透明 TX 凭据和渲染器 RX 身份。每个连接拥有自己的帧额度、分配预算、递增视口版本和显式清理；Remote 方法绝不返回凭据。视口尺寸、缩放、待完成控制和事件积压均受限。

没有 Desktop 共享纹理及兼容接收器路径时，Host 不打开接收器。替换通道会重新探测原生支持。缺少支持时返回原因，创建通道拒绝，且不能声称已验证原生设备。帧丢失会先使通道失效，防止生产者再次写入该纹理。关闭会等待接收器资源；任何超时都不代表 GPU 已完成。

Client 只路由通道/连接/世代元数据匹配的帧，归还丢弃的租约，并通过支持 VideoFrame 的浏览器 API 呈现保留视图。生成的 Remote 暴露视口更新及通道事件，不暴露生产者凭据。[Office](../client-ui-office-frame-forwarding/README.zh.md) 是当前消费者；[Desktop 集成](../office-frame-forwarding-bundle/desktop-integration.md)拥有 shell hooks。

配置控制最大帧数、共享窗口字节、请求期限、待完成请求和排队事件。默认值在 Config schema 中声明。每通道至少需要三个表面。原生接收器构建记录必须匹配当前平台、协议 2，以及可转移 TX/生产者本地句柄能力。

## 模型体验

无，原生预览只改变呈现，不创建模型提示词、工具或 Session 事件。

#### KV Cache 影响

无；不修改模型请求或保留前缀。

## 已知限制与延后工作

- 原生接收器源码要求匹配的 Desktop hop/ingress sink ABI 和目标 C++ 工具链；本任务不构建或安装它。
- 使用外部原生 fake 的 Loader 测试验证策略和生命周期，不验证真实纹理、视频时序、GPU 内存回收或平台设备兼容性。
