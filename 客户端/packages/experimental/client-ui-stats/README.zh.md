---
description: "从既有轮次与步骤事件派生的可选统计视图。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-stats

[English](README.md) | 中文

## 概述

在既有 Conversation 视图旁增加可选的“统计”标签。轮次行可展开步骤，展示上下文与输出 token、缓存命中率、首 token 延迟、模型与工具耗时、输出速度和总用时。它只读取既有 Session 事件，不新增模型调用或工具。

## 使用本包

在提供 `slots`、`sessions`、`uiConversation` 和 `locale` 的 Client 组合中显式添加本实验包。它不属于默认 Web bundle，没有配置字段。

```yaml
- name: '@deepseek-ai/dsh-experimental-client-ui-stats'
```

表格覆盖当前已加载事件窗口。展开轮次不会请求历史；“更早历史”按钮调用既有 Session 分页操作。加载、空数据和打开失败状态使用本地化反馈。容器查询在窄面板中把表格行变成带名称的卡片；展开按钮可通过键盘操作，并提供 `aria-expanded`。

## 测量语义

上下文为未缓存输入、缓存读取、缓存写入 token 之和。缓存命中率为缓存读取除以上下文，轮次按提示词 token 加权。轮次上下文取最后一个已测步骤，输出和已测耗时累加步骤。首 token 延迟使用第一个非空文本、推理或工具增量，也读取持久 Assistant 消息内的压缩记录。模型耗时为步骤开始到完整响应，输出速度为输出 token 除以首 token 到完整响应的时长。

工具用时累加已配对的顶层调用时长。内部工具墙钟测量对并行重叠区间只计一次。开始事件缺失、usage 缺失、调用未配对和生成间隔为零时显示未知，不猜测数据。中断轮次会结束运行标记，但不会补造步骤结束时间。

每个步骤由一个 Conversation Definition 增量折叠。Session 自有 target builder 汇总变动的轮次，渲染器不扫描原始历史，也不展开压缩流。字典、Definition、视图和 Slot 注册随插件 fiber 撤回。既有 Chat、中转路由、专家编排、模型选择与预算不受修改。

## 模型体验

无。本插件只观察既有事件，不贡献工具、提示词章节、模型请求、token 消耗或持久 Session 事件。

#### KV Cache 影响

无；本包不改变提示词，也不构造提供者请求。

## 已知限制与暂缓事项

- 统计覆盖当前窗口，而非完整会话总量；Client 不可见的历史无法推断。
- 不把 Code-Mode 内部 dispatch 再加到顶层工具用时，避免对父 runner 重复计时。
- 历史分页失败遵循 Session Controller 的错误报告，本插件无法恢复缺失的时间戳或 usage。
- 本包不会自行加入默认 profile；共享构建与 profile 注册属于组合它的应用。

## 进一步探索

参见 [Conversation Definition](../../../docs/subsystems/conversation.zh.md)、[轨迹](../../client/ui-trajectory/README.zh.md)和 [Session Controller](../../api/session-controller/README.zh.md)。
