---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-file-actions

[English](README.md) | 中文

## 概述

授权原文件保存与图片复制。

fileActions 服务通过源所有者的 read 回调保存原始字节，不保存渲染后或转换后的预览。Web 向浏览器发起下载后返回 requested。Desktop 仅接收字节，写入完成后返回 saved 和目标路径，原生选择器取消则返回 cancelled。文件及图片菜单贡献在捕获的 Session 下重新读取工作区文件。

PNG 剪贴板写入保留原 PNG 字节；其他受支持图片解码后转为 PNG 以便粘贴，像素上限为 16,777,216。剪贴板操作不修改可下载原文件字节。Desktop 定位仅接受同一存活窗口成功保存的路径；渲染器 URL 或原始源路径不能请求原生读取。

## 模型体验

- 工具可用性与提示：不变；这些仅为展示层命令。
- 模型可见状态与日志：不变；字节为临时数据，不进入 Session JSON 或布局持久化。
- Token 与 KV 缓存：不变。

## 已知限制与延期工作

Web 无法确认保存位置或定位下载文件。远程图片遵循浏览器 CORS 规则，不提供特权跨域或任意本地文件读取适配器。

所有权与组合参见 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)。
