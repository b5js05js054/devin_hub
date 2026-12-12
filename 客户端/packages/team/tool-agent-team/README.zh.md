---
description: "让模型在显式开启的 Team 树中创建、发消息与协调 teammate 的工具。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-agent-team

[English](README.md) | 中文

## 概述

任务工具与协作指引仅在根的持久化 Team 选择开启时安装。已有子 Agent 无需重建即可观察选择；卸载插件只移除自己的贡献，不修改保存的模式或共享看板。旧版创建、路由、身份与任务操作通过兼容包和 profile 保留。

本包让模型创建正式 teammate、给本地专家发送消息、查看可用状态、等待进展，并在共享任务板上协作。启用团队的树内，模型使用本包注册的同名工具。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 `@deepseek-ai/dsh-agent-team` 上挂载本包，Lead、正式 teammate 和普通本地子代理就能使用团队工具和协作指引。每个代理通过必需的 runtime context 获取当前角色和目标地址。`spawn_teammate` 原样发送初始任务。

### 何时选择

当模型应该自行创建与协调 teammate、而不是由人来操作 subagent 控件时，选择它。Team 控制工具只在 Team member 作用域覆盖旧全局控制工具。普通委派工具可通过不同名称并存；启用的消费者在每个成员作用域共享一份路由发现定义。

### 最小工作示例

对现有组合的最小增量是 [agent-team README](../agent-team/README.zh.md#smallest-working-setup) 中的两包片段：持久会话存储、团队领域包与本包。在这里配置 teammate 后端与可选的子级选择：

```yaml
- id: tool-agent-team
  name: '@deepseek-ai/dsh-tool-agent-team'
  config:
    freshProvider: spawn
    forkProvider: fork
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `freshProvider` | `spawn` | 启动 fresh teammate 的提供方 |
| `forkProvider` | `fork` | 启动 fork teammate 的提供方 |
| `interrupt` | `true` | 注册 Lead 专用的中断工具与指引 |
| `modelSelectionSettings` | `false` | 复用普通 subagent 的宿主偏好与持久 Session 路由白名单 |
| `agentOptions` | — | fresh teammate 的 LLM 默认值；省略字段继承兼容的父级值 |
| `agentPreset` | — | fresh teammate 默认使用的独立 preset |
| `allowedAgentPresets` | — | 暴露为 `agent_preset` 的非空 preset 白名单；配置默认值时必须包含它 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-agent-team)是每个受支持字段及其 JSDoc 的穷尽式真源。

试试这样要求 Lead 模型：「创建一个名为 reviewer 的 teammate 检查 diff，再把变更摘要发给 reviewer」。模型会调用创建工具，然后调用消息工具。

<a id="child-model-and-preset-selection"></a>
### 子级模型与 preset 选择

`modelSelectionSettings: true` 要求与[普通 subagent](../../subagent/tool-subagent/README.zh.md#selecting-a-child-llm) 相同的宿主设置服务。全新 root 只捕获一次精确 provider/model 白名单；子级继承该记录策略，没有策略的历史 Session 保持固定路由。后续宿主偏好修改不会改变已记录的决定。手动选择的 Session 暴露 `provider`、`model`、`reasoning_effort` 与 `list_subagent_models`。provider 和 model 必须同时提供。手动调用在预留 teammate 名称前执行白名单与有效路由、推理等级预检；禁用时强行传入隐藏选择字段也会拒绝。智能路由为受支持的本地 fresh teammate 覆盖显式和已配置的 LLM 选择，并保留 `maxTokens`；fork 与外部提供方保留原有模型选择行为。可选的 `task_kind` 与 `task_complexity` 必须成对提供，使用共享 subagent 类别与难度；非法组合在预留名称前拒绝。Lead 拆分独立任务，按实际工作与难度标注，不额外调用模型分类。目录成员资格仍仅供参考。

fresh teammate 可以使用 `agentOptions`、配置的 `agentPreset`，或模型从白名单选择的 `agent_preset`。工具发布前会校验 preset 引用；选择不能绕过配置白名单。fork teammate 继承 Lead 的 preset，拒绝显式 preset 覆盖，不应用 fresh 专用默认值。模型选择策略和校验通过 subagent runtime 与普通委派共享，不另建一套 Team 策略。

### 模型能做什么

工具分为四类能力：

- **创建 teammate**——`spawn_teammate` 接收名字、描述与初始任务；只有 Lead 可以调用它。
- **发送消息**——`send_message` 在最近的步骤边界对运行中的成员进行 steering（中途引导）、启动或恢复非活动成员。
- **查看与等待**——`list_agents` 返回各成员的 `target` 与可用状态；`wait_agent` 等待调用方 next-step inbox 中的输入；`interrupt_agent` 停止 teammate 的当前轮次（仅限 Lead）。
- **管理任务板**——`team_task_create`、`team_task_list`、`team_task_get` 与 `team_task_update` 添加、浏览、读取与更新共享任务。

将 `list_agents` 返回的 `target` 传给 `send_message` 或任务工具的 `owner` 参数。正式 teammate 使用名字。本地可续写专家的 `role` 是 `subagent`，`description` 是启动标签，`target` 是唯一的具名路径或旧式 `subagent:<session id>`。专家运行期间就会出现，多个专家可以有相同标签。`ownerName` 使用相同地址。只有 Lead 可以中断正式 teammate 或重新指派任务。处于 `inactive` 的代理可以接收后续消息。

### 成功与失败的表现

`send_message` 返回 `{ "sent": true, "messageId": "<accepted inbox id>" }`，使用领域服务返回的真实目标收件箱身份。它仅确认接收，不代表已读、已处理、任务完成或同步存储 flush；发送失败会作为工具错误报告，不返回成功回执。Peer 内容保留发送者的 `agent-message` 来源，属于 agent 编写的输入，不是人类指令或权限授予。新的 next-step 输入已待处理时，`wait_agent` 返回 `{ timedOut: false }`，但不消费输入；否则等待输入到达、超时、调用取消或所属插件卸载。它不唤醒其他成员，也不观察任务板变化。同一模型工具调用内的重复等待不会反复报告相同待处理输入。基于过期 revision 的任务编辑会被拒绝，而不是覆盖更新的成果。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释适配器背后的设计决策并指出实现它们的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

适配器建立在三项承诺之上：

- **按作用域，而非全局。** 每个注册都位于成员 Agent（智能体）自己的 `ctx` 上；安装依据 Agent 发布时可用的成员身份。
- **声明式结果，紧凑 JSON。** 每个工具都声明完整结果 schema，并把该值渲染为紧凑 JSON，因此编译器会对照向模型承诺的结果检查 `execute`，任何结果都不会在缩进上消耗 token。
- **领域掌握裁决权。** 工具委托给 `ctx.agentTeams`，后者强制执行 Lead 权限与 revision 校验；适配器不添加更弱的路径。

[Agent Teams Agent Note](../../../.agents/notes/implemented/feature/2026-08-05-agent-teams.zh.md)负责模型侧与 scoping 决策。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置、固定策略文本与 scoped 工具注册 |

### 策略与工具

member scope 上的一个 `team:policy` 段落说明共享的协作规则；固定文本与工具注册都声明在 [`src/index.ts`](src/index.ts)。树的持久化 Team 选择开启时，工具 schema 注册在成员 scope 中。Inbox 等待实现通过正式发布的 `@deepseek-ai/dsh-tool-subagent-control/internal/wait-agent` 模块与普通 subagent 控制工具共享，不在运行时导入 TypeScript 源码导出。与旧全局 continuable-subagent 控件同名的 scoped 注册只会为团队成员覆盖这些全局控件。共享选择辅助函数、持久策略 projection 与引用计数的发现能力属于 subagent runtime；普通与 Team 消费者可按任意顺序加载，卸载任一方后，发现能力会保留到最后一个消费者释放。

### 按作用域注册与拆除

全局挂载时，各树分别安装团队工具。挂载在预设或代理上时，工具只安装到 Lead 属于该作用域的树，包括使用其他预设的专家。已在线、新创建和冷恢复的代理使用同一规则。释放代理或卸载插件时会撤销对应注册。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从领域服务逐步进入精确 schema 与设计背后的决策。

- [agent-team 包](../agent-team/README.zh.md)——这些工具背后的 `ctx.agentTeams` 领域服务。
- [Agent Teams 子系统](../../../docs/subsystems/agent-team.zh.md)——持久 Team 类型与服务 API。
- [生成的工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-agent-team)——模型接收的每个工具 schema。
- [Agent Teams Agent Note](../../../.agents/notes/implemented/feature/2026-08-05-agent-teams.zh.md)——模型侧、scoping 与隔离决策。

-----

<a id="model-experience"></a>
## 模型体验

### Team 策略与工具

#### 模型看到什么

共享策略说明任务板、文件协作、消息投递与等待。必需的 runtime context 标明当前角色，即 Lead、具名 teammate 或带精确地址的本地子代理。关闭可选 context 时仍保留该身份，压缩后会恢复。从宿主创建的普通 fork 拥有自己的 Lead 身份。

#### Token 影响

每次 Team member 请求都有固定策略与 schema 成本；启用模型或 preset 选择时，仅增加配置的字段与发现 schema。身份是完整 runtime-context 快照的一部分。保留的快照未变化时不追加消息；context 变化或被移除时，loop 追加包含身份的完整快照。工具调用会增加紧凑 JSON roster、task、wait 或 receipt 结果，包括获准 inbox 的 `messageId`。agent 编写的 peer 内容保留在 target 历史中，不授予人类权限。

#### KV Cache 影响

provider／model、共享 system 策略和工具 schema 相同时，fork 保留父请求前缀并追加任务与当前 runtime context。工具结果与 peer 消息追加在可复用请求前缀之后。原先在 system prompt 中记录身份的 Session，首次使用此布局请求时可能改变该前缀；提供方实际缓存命中仍为尽力而为。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明策略与工具无法为一支团队保证什么。它们是当前包约束，不是与其他协作方式的对比。

- **提示词策略只负责协调，不负责 confinement**——它无法阻止 Bash 或外部进程写入重叠文件。
- **没有 Web 控制功能**——浏览器 roster 与任务板呈现不属于该运行时包。
- **模式选择由根拥有**——这些工具不能自行启用；用户或 Host 必须在根上选择 Team 模式。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
