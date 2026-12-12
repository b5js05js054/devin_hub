---
description: "安装随附、默认关闭的原生 CUA 组合。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-cua-bundle

[English](README.md) | 中文

## 概述

dsh 安装随附本可选组合包，用于声明原生 Computer Use 提供方。它不是 base、Web 或 Desktop 的默认项，不替换现有 Windows 工具。两个平台条目都保持禁用，只有显式 profile 补丁才能启用其中一个。

## 使用本包

在“插件”中为指定 profile 启用本组合包后，只在匹配的平台为 `cua-windows` 或 `cua-macos` 设置 `disabled: false`。同时挂载两个提供方会报错。原生准备和安全要求见 [Windows 提供方](../cua-windows/README.zh.md)，仅工具 stdio 见[独立 MCP](../cua-mcp/README.zh.md)。

## 模型体验

### 可选原生组合

#### 模型可见内容

原生条目禁用时不增加任何内容。启用的提供方提供自己的工具和指引。

#### Token 影响

禁用的组合不消耗模型输入。启用后的操作遵循对应提供方的图片和文本规则。

#### KV Cache 影响

启用提供方会改变该 profile 的工具和指引前缀。

## 已知限制与后续工作

原生设备验证、打包 helper 分发、外部 MCP 客户端兼容性及完整平台矩阵均未验证。仅安装本 bundle 不能证明以上任何一项。
