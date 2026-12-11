---
kind: upgrade-guide
description: "Desktop 的 browser 调用要求用户授权侧栏页面，不再另开 CLI 浏览器。"
---

# Desktop 的 browser 调用要求侧栏授权

[English](guide.md) | 中文

## 变更

随包分发的 Desktop `standard`、`ptc`、`cordis` 和专家 preset 将 browser 工具的 `unbound` 策略设为 `refuse`。没有已授权侧栏页面时，调用现在返回拒绝，不再启动独立的 agent-browser CLI（命令行界面）。Stop、关闭页面和监听器丢失都不会恢复控制权。动态召唤的浏览器专家使用同一 Desktop 策略。Web 与 headless profile 保留默认的 `unbound: cli` 行为。

## 迁移

1. 在 Desktop 侧栏打开 Browser 并导航到目标页面。在要求调用方 Session 操作该页面之前，通过 Allow 授权。使用 Stop 撤销控制权；只有再次显式 Allow 才会恢复。
2. 自定义 Desktop preset 需在其 `@deepseek-ai/dsh-tool-browser` 行设置 `unbound: refuse`。不要启用 CLI 回退来绕过已停止或不可用的侧栏页面。已有自定义 profile patch 可能覆盖随包分发的 preset 行，必须单独检查。
3. 确认 Allow 之前的 browser 调用被拒绝，授权后的调用操作可见侧栏页面，Stop 之后的调用持续被拒绝且不会另开浏览器。支持的同页命令见 [browser 工具参考](../../../../packages/browser-use/tool-browser/README.zh.md#authorized-desktop-page)。
