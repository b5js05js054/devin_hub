# @deepseek-ai/dsh-experimental-tool-environment

[English](README.md) | 中文

## 概述

可选的持久化执行主机选择。受信任调用方为每个 Session 校验并提交一个主机和目录，不改变其原始工作区或已有进程。

## 使用此包

与环境注册表、execution-world 服务、文件系统、沙箱策略、工作目录服务、工具、Session 投影和系统提示词一起挂载。`set(agent, { host, cwd }, signal)` 先校验已注册的提供者和规范目录，再追加完整的 `plugin:tool-environment/selection` 记录。相对目录以同一已选主机的当前目录为基准；切换主机时使用该主机配置的默认目录。目录缺失、取消和打开失败保留先前选择。每个 Session 的并发修改串行执行；重复相同选择不追加记录。

浏览器消费者从 `/types` 导入选择与投影类型。`selectionOf` 读取已注册的 `toolEnvironment` 投影。未选择时使用现有本地 Session 目录；恢复和分叉回放已提交的选择。无效持久化记录会拒绝执行，不会隐式选择本地。投影未注册时以 `HOST_SELECTION_UNAVAILABLE` 拒绝读取，不视为尚未选择。已移除的提供者仍不可用。

`allowHostSwitch` 默认为 `false`。关闭时，`change_host` 执行器以 `HOST_SWITCH_DISABLED` 拒绝模型发起的调用，包括直接工具执行。受信任调用方仍可使用 `set`。选择不会改变沙箱权限、登录、启动 SSH 或重启终端。

## 模型体验

`change_host` 返回已提交的主机和规范目录。已选主机和目录通过 system-prompt 服务贡献必需的运行时上下文，由常规请求路径记录上下文快照。选择记录不含凭据或提供者对象。

#### KV 缓存影响

主机修改更新运行时用户上下文，不改变缓存的系统提示词前缀。每次已提交的变更保留一条小型插件记录。

## 已知限制与延期工作

文件系统和命令消费者必须显式解析 execution-world 服务；挂载选择服务不会替换环境中的服务。根调用同步捕获选择与既有策略，仅在需要时打开精确注册的提供者，并与嵌套调用共享。同一文件系统保留原始工作区根；其他文件系统必须通过 `processPathFromHostPath` 映射该根。在受限的既有策略下，不同文件系统及其配对 shell 必须声明沙箱约束能力，否则整个已选执行世界不可用，包括读取。缺失的已选能力不会由 Host shell 补足。SSH 连接和客户端选择器需要独立提供者与消费者。
