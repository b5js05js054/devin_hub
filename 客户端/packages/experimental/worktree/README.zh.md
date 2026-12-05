---
description: "按照调用 Session 的文件策略创建并进入保留的 Git 工作树。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-worktree

[English](README.md) | 中文

## 概述

从本地提交创建隔离的检出目录，在其中继续同一个 Session，或显式隔离选定的进程内子代理提供方。每次操作创建新的具名分支，源检出目录保持不变。所有写入均受现有沙箱约束。手动创建始终保留文件与分支。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [深入探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

将服务与 `workingDirectory`、`fs`、`subprocess`、`sandbox` 和 `sandboxPolicy` 提供方一起挂载。模型需要此操作时，再添加工具包。

```yaml
- name: '@deepseek-ai/dsh-experimental-worktree'
- name: '@deepseek-ai/dsh-experimental-tool-worktree'
```

`ctx.worktrees.create(agent, { name?, from? }, signal?)` 创建新分支与检出目录，再通过 `ctx.workingDirectory.set` 进入规范化的检出目录。`from` 在创建前解析为本地提交，默认是 `HEAD`；暂存、未暂存、未跟踪以及被忽略的源文件均不复制。`baseCommit` 报告解析出的提交对象名称；仓库本地的替换引用仍作用于检出的内容。检出操作禁用已配置的 Git clean、smudge 和 process 过滤器，不修改仓库配置。分支或检出路径已存在时会报错。返回记录包含 `path`、`branch`、`baseCommit` 和 `repositoryRoot`。

默认检出目录是 `<current checkout root>/.agents/worktrees/<name>`。返回的 `repositoryRoot` 是调用方当前检出目录的顶层目录；如果它是链接检出目录，工作树父目录就嵌套在其中。省略名称时，使用 `worktree-` 加 UUID。仅当服务的分配操作创建了父目录时，服务才会写入内容为 `*` 加换行符的 `.gitignore`；已有文件与忽略规则保持不变。相对路径 `directory`、生成名称使用的 `namePrefix`、可执行程序与进程限制可在[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-experimental-worktree)中查阅。

### 为子代理和 Teams 显式启用隔离

`subagentProviders` 默认为空列表。要隔离选定的提供方，请为它们注册不同的名称，并将本服务挂载于共同父级作用域。`sessions`、`sessionProjections` 和 `subagents` 就绪时，隔离功能随即启用，Loader 条目的先后顺序不影响启用。

```yaml
- name: '@deepseek-ai/dsh-subagent-spawn-in-process'
  config:
    providerName: isolated-spawn
- name: '@deepseek-ai/dsh-subagent-fork-in-process'
  config:
    providerName: isolated-fork
- name: '@deepseek-ai/dsh-experimental-worktree'
  config:
    subagentProviders: [isolated-spawn, isolated-fork]
```

通过现有子代理或 Team 的提供方配置选择 `isolated-spawn` 或 `isolated-fork`，无需手动调用 `create` 或切换父代理目录。子代理初始化会被等待：从继承目录已提交的 `HEAD` 创建检出目录，仅切换子代理目录，初始化失败则拒绝启动。此操作不复制源目录的脏文件，也不增加写权限。未列出的提供方继续使用继承的共享目录。

子代理停止且工作排空后，仅当检出目录没有修改、未跟踪或被忽略的文件，且 `HEAD` 仍为记录的基线时，清理才移除本服务创建的检出目录及未变更的分支。新提交、本地文件、分支或注册信息变化、清理被拒、携带工作成果的取消以及无法确定的结果都会保留检出目录。清理不强制删除，也不合并。返回结果的诊断和运行时生成的父代理结算通知报告路径、分支与记录的结果，不将这些文字归为子代理模型的发言。

从结果的 `diagnostic` 找到 `Worktree review:` 行。通过 `job_output` 领取的专家结果也提供此入口。该行的 JSON 引用给出私有溢出文件的位置、字节数和读取方式。审阅文件标明子代理、分支、初始基线、检出状态与宿主记录的停止原因。私有存储未挂载、保存失败或仅元数据就超过限额时，诊断会给出原因和检出位置。

报告将已跟踪文件与初始基线比较，包含提交、新增与删除。暂存内容与磁盘版本不同的条目标有 `basis: "index"`。未跟踪文件须同时出现在 Git 清单和本子代理在检出目录内成功的 `write` 或 `edit` 记录中，才会包含补丁。其他未跟踪文件仅计数。忽略文件、子模块内容、二进制正文和符号链接目标不进入报告。`partial` 表示有省略，`unavailable` 表示检查失败。每个子代理最多列出 32 个文件版本和 32 个测试作业。`maxOutputBytes` 也限制整个 JSON 文件的 UTF-8 字节数，默认为 65,536 字节。超限补丁仍可在保留的检出目录中审阅。

测试证据取自本子代理已记录的 `bash`、`pwsh` 作业。支持的简单命令包括 Node 测试运行器、运行模式的 Vitest、`pytest` 和 `npm/pnpm/yarn test`，可带受支持的选项与测试相对路径。各条目给出命令、作业和事件序号。已确认的退出码为零记作 `passed`，非零记作 `failed`，作业被终止记作 `cancelled`，缺少可确认的退出结果记作 `unconfirmed`。`none-recorded` 表示宿主没有符合条件的记录，涵盖未执行测试的情况。复合命令、原始输出和继承的会话事件不进入报告。整理报告不会执行测试。

子代理日志通过 `plugin:worktree/isolation` 记录检出身份和清理结果。如果最终生命周期记录无法 flush，结果诊断会明确说明无法确认冷恢复；不会为补偿该失败而强制清理。冷恢复会验证并复用保留的检出目录，不重建替代目录，也不悄悄回退父代理目录。已移除、缺失、被替换或状态损坏的工作树拒绝恢复，应另建子代理。有序关闭子代理使用相同清理流程。如果插件或进程在清理前开始停止，则保守保留检出目录；进程突然退出可能留下 `active` 状态，下次恢复时仍会验证。恢复隔离子代理时须保持本插件挂载。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

Git 与目录分配通过挂载的子进程及沙箱提供方执行，沿用调用 Session 的文件策略。创建操作不会扩大目标目录或共享 Git 管理目录的写权限。目录创建独占申请目标路径；取消或初始化失败可能留下已有产物，错误会包含其路径。服务销毁会中止待完成操作，并等待它们结束。

| 源码 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 解析源提交、创建检出目录并发布新的工作目录 |
| [`src/process.ts`](src/process.ts) | 约束字面参数、限制输出并等待进程终止 |
| [`src/directory.ts`](src/directory.ts) | 申请目标目录并初始化新建工作树父目录的忽略文件 |
| [`src/isolation.ts`](src/isolation.ts) | 初始化选定子代理、保守结算检出目录归属并追加结果诊断 |
| [`src/isolation-state.ts`](src/isolation-state.ts) | 在分叉和恢复时验证并投影子代理自己的生命周期记录 |

Git 的注册信息和工作目录服务的 Session 目录仍分别为各自权威来源。仅主机使用的隔离投影从子代理日志重建分配身份与最新清理结果，排除分叉祖先记录。

</details>

-----

<a id="further-exploration"></a>
## 深入探索

- [工作树子系统](../../../docs/subsystems/worktrees.zh.md)——请求、结果与服务参考。
- [工作目录](../../session/working-directory/README.zh.md) — 记录的 Session 目录与目录切换。
- [工作树工具](../tool-worktree/README.zh.md) — 面向模型的创建操作。
- [子进程](../../subprocess/subprocess/README.zh.md) — 进程所有权与执行环境。
- [创建决策](../../../.agents/notes/implemented/feature/2026-09-13-explicit-worktree-creation.zh.md) — 保留检出目录与既有写权限。

-----

<a id="model-experience"></a>
## 模型体验

通过工作树工具结果、子代理记录的工作目录和返回给父代理的检出目录清理报告间接影响模型。

#### KV Cache 影响

工作目录和结算消息会为检出路径、分支和清理结果追加 token。已有系统前缀可继续复用，生命周期记录保存在会话日志中。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- **保留产物**——手动创建和初始化失败保留产物。子代理隔离只移除能确定为空的分配结果。保留的工作需显式审阅，由用户控制集成或删除，不会自动合并。
- **恢复可用性**——空检出目录自动移除后，该隔离子代理不可恢复。保留的子代理依赖本插件及原检出目录与分支；取消显式启用不会迁移目录。进程丢失不执行清理。
- **仅限本地提交**——创建操作不会获取远端提交或部分克隆中缺失的对象、初始化子模块、安装依赖或复制未提交文件。Git 满足执行要求时，本地对象缺失会导致创建失败。
- **过滤器处理前的内容**——检出时跳过已配置的过滤器，以避免执行仓库配置的程序或隐式下载。Git LFS 指针与加密 blob 保持存储时的形式；拉取实体内容或解密由用户另行执行。
- **执行要求**——子进程提供方必须在与文件系统提供方相同的执行环境中提供 Git 与 Node。Git 必须识别 `GIT_NO_LAZY_FETCH`：Git 2.45 及 2.39.4、2.40.2、2.41.1、2.42.2、2.43.4、2.44.1 维护版本均支持；更早的版本会忽略该变量并继续执行而不报错，因此创建操作可能从 promisor 远程获取缺失的部分克隆对象。`git --no-lazy-fetch` 选项会拒绝这些版本，但它仅在 Git 2.45 及以后存在，也会拒绝上述已修补的维护版本。现有沙箱必须允许写入检出目录与共享 Git 元数据。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

沙箱内的 Node 子进程提供[文件系统服务](../../fs/fs/src/index.ts)未公开的独占目录创建能力，并确定父目录是否由本服务创建。文件系统契约允许 [fs-local](../../fs/fs-local/src/index.ts) 等普通提供方在写入时忽略 `sandboxPolicy`；`createIfAbsent` 保护文件，但既不执行权限约束，也不确定目录由谁创建。将目录分配和忽略文件创建放在与 Git 相同的进程沙箱内，可保留对已有检出路径的拒绝行为，并落实创建 `.gitignore` 的条件。

</details>
