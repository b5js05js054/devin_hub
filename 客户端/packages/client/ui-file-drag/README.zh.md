---
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-file-drag

[English](README.md) | 中文

## 概述

原始字节文件拖拽准备。

fileDrag 服务在拖拽手势前通过源所有者准备经授权的 Blob。Desktop 接收字节副本，为私有临时文件签发不透明、绑定窗口的 handle。原生启动仅消费一次 handle；取消、窗口导航、插件卸载和应用退出会淘汰未使用的准备。

同页浏览器传递使用实例级 token，而非文件系统路径。原生准备不修改输入框使用的既有 Session 绑定预览图片 token。独立导出控件可启动外部拖拽，显示图片仍保留内部附件手势。

## 模型体验

- 工具可用性与提示：不变；这些仅为展示层命令。
- 模型可见状态与日志：不变；字节为临时数据，不进入 Session JSON 或布局持久化。
- Token 与 KV 缓存：不变。

## 已知限制与延期工作

原生拖拽需要可信 Desktop preload 和主进程处理器。仅字节实现会复制文件，不借用任意 Host 路径。已交给系统的临时副本保留 `DSH_DESKTOP_FILE_DRAG_GRACE_MS`（默认 300000 毫秒）后删除，应用退出也会清理。

所有权与组合参见 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)。
