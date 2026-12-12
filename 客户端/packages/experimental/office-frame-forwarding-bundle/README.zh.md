---
description: "Desktop 原生 Office 预览的显式选配组合。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-office-frame-forwarding-bundle

[English](README.md) | 中文

## 概述

本 bundle 组合真实的[共享纹理桥](../shared-texture/README.zh.md)、[帧转发服务](../frame-forwarding/README.zh.md)和 [Office 消费者](../client-ui-office-frame-forwarding/README.zh.md)。不存在单独的 Office 传输包装包。补丁先插入共享服务，再插入 Office 消费者，不替换既有 PDF 转换器、文档工具或电子表格查看器。已交付默认 profile 不激活它。

Desktop 部署必须提供通用原生传输，预览所有者必须声明原生 body/action slot；bundle 本身不拥有 Electron main/preload 代码。[Desktop 集成](desktop-integration.md)记录准确 hooks、原生依赖、只读保障及验证限制。原生不可用或尝试失败时，仍选择 PDF/表格回退。激活不包含外部账号或 Office 应用启动。

## 模型体验

无，原生预览只改变呈现，不创建模型提示词、工具或 Session 事件。

#### KV Cache 影响

无；不修改模型请求或保留前缀。

## 已知限制与延后工作

- 当前 Desktop 传输报告 `native-payload-unavailable`；尚未交付匹配的已构建 receiver/hop/ingress 载荷。启用本 bundle 不提供原生呈现，PDF/表格预览继续保持选中。
- 真实 Windows/macOS 设备渲染、Office 保真度和 GPU 生命周期仍需单独验收；Loader 测试只替代外部原生/引擎。
