---
description: "可选的分页只读工作区和普通会话元数据工具。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-session-list

[English](README.md) | 中文

## 概述

`list_workspace` 和 `list_session` 发现轻量元数据，不恢复 Agent，也不读取冷会话对话日志。工作区可以为空，普通会话可以归档或不属于任何工作区。

## 使用本包

此可选 Host 插件没有配置字段，默认 profile 不挂载。仅在允许调用者查看整个运行时的工作区和普通会话元数据时启用。依赖 `tools`、`sessions`、`sessionQuery`、`workspaceRegistry` 和 `sessionProjections`，投影缓存为可选依赖。

```yaml
- id: tool-session-list
  name: '@deepseek-ai/dsh-tool-session-list'
```

工具可用即授予整个运行时的元数据读取权限；没有逐 Agent 工作区 ACL 或隐式目录限制。外部 bridge 仍须在执行器实施权限检查，本插件不扩展其白名单。

### 分页与筛选

两个工具返回 JSON 数组。`limit` 默认 20，接受 1–100；`offset` 默认零，必须是非负安全整数。先筛选和排序，再分页。下页 offset 增加本次返回行数，空数组表示结束。

`list_workspace` 保留注册表顺序，包含空工作区。返回 `workspace_id`、`title`、`path`、`created_at` 和 `updated_at`。

`list_session` 接受可选 `workspace_id` 和 `archived`。不指定工作区时包含未归属会话；指定后使用记录的成员 header，不按 cwd 匹配。archived 默认 false，按会话自己的 ID 匹配。始终排除 subagent 来源会话。返回 `session_id`、可空 `title`、`created_at` 和 `updated_at`。

会话先按最近人工提示时间降序，再按 ID 升序。创建时间既是 `updated_at` 的回落值，也是下限；assistant 消息、Agent 转发消息和标题修改不更新此时间。时间均为 ISO 8601。

### 元数据与失败

活跃 Session 读取注册的 `title` 和 `sessionListMetadata` 投影。当前运行时由 Session controller 注册 `sessionListMetadata`；未挂载时活动时间回落至创建时间。冷会话使用 `cachedSnapshot` 或前代标题缓存，缓存缺失也不打开日志。标题缺失为 `null`，活动元数据不可用时采用创建时间。列表调用不重建缓存。

限定工作区的列表通过 `Workspace.getSessionHeaders()` 读取，不发生持久化 I/O。全局列表枚举持久化和活跃 header。两条路径都不创建或挂接 Session、不激活 Agent、不修改工作区记录。

分页无效或未知 `workspace_id` 返回 `INVALID_ARGS`。存储或查询失败使调用失败；取消不返回部分结果。这些失败不会改变会话和工作区。

## 实现

[插件入口](src/index.ts) 负责工具定义和纯调用展示器。[列表模块](src/list.ts) 在读取前校验分页，选择候选 header、读取投影元数据并排序。[工作区注册表](../../workspace/workspace/README.zh.md) 持有成员关系；[Session query](../session-query/README.zh.md) 负责全库枚举；[投影缓存](../../session/session-projection-cache/README.zh.md) 持有冷元数据。

## 模型体验

### 工具定义与结果

#### 模型看到什么

模型获得 `list_workspace` 和 `list_session` 定义以及紧凑 JSON 数组结果。不新增独立 system-prompt 章节。元数据缺失通过 `null` 标题和创建时间活动值明确表示。

#### Token 影响

可用工具定义贡献请求 token，每次调用追加参数和返回页。分页限制行数，不限制标题和路径长度。

#### KV Cache 影响

工具可用性不变时定义稳定。调用和结果追加历史，不替换旧消息；启停工具会改变定义前缀。

## 已知限制与延后工作

- **冷元数据可能缺失或陈旧** — 列表不会读取完整冷日志刷新；`null` 无法区分无标题和标题元数据不可用。
- **非快照分页** — 并发修改可能导致条目跨页移动。分页前读取所有候选，因此页大小不限制总工作量。
- **同步排序** — 筛选和排序期间不能及时响应取消。
- **运行时全局元数据** — 向受限调用者开放前需单独设计逐 Agent 工作区授权策略。
