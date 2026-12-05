---
kind: upgrade-guide
description: "即使配置 permission 为 allow，无人值守的 ACP 委派现在也会拒绝工具授权请求。"
---

# 在父会话中审阅 ACP 授权请求

[English](guide.md) | 中文

## 变更

此前，在 profile 中设置 `permission: allow` 会让无人值守的 `@deepseek-ai/dsh-subagent-acp` 委派接受符合条件的工具请求。提供方仍可加载这项配置，现在会拒绝所有无人值守的授权请求。依赖自动批准的作业可能因此无法取得预期结果。

## 迁移

1. 在 profile 配置叠加文件的提供方行设置 `permission: reject`。无人值守任务应选用外部助手在此设置下可以完成的操作。
2. 需要人工审阅文本时，在支持命令的 profile 中为可信的本地助手设置 `sessionCommand: review`。输入 `/review new` 启动，使用 `/review send <文本>` 发送，再用 `/review status` 查看请求。[配置示例](../../../../examples/acp-session/README.zh.md)
3. 核对界面显示的工具、输入和请求编号。`/review allow <id>` 对当次文本审阅授权一次，`/review reject <id>` 拒绝请求。用 `/review status` 核对结果。从旧的单次任务迁移时，需要新建交互会话。
