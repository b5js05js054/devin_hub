# @deepseek-ai/dsh-experimental-forge-bundle

[English](README.md) | 中文

## 概述

需显式启用的可选组合，包含 [Forge 注册表](../forge/README.zh.md)、GitHub 和 GitLab 提供方、[所有者评审面板](../client-ui-forge/README.zh.md)，以及[工作树服务](../worktree/README.zh.md)和其模型工具。所有已发布默认配置均不启用此 bundle。

## 使用此包

仅在需要代码评审访问时将此 bundle 加入配置。声明的 `cordis.patch.yml` 插入 `optional-code-review` 组，组内六行均可独立覆盖配置。模块入口没有插件 apply 函数：真正的运行时组合由 patch 声明，不另建隐藏插件树。禁用该组会撤销全部六项贡献。

组合依赖配置已有的 Agent、文件系统、子进程、沙箱、策略、工作目录和工具服务。挂载不会登录、读取代码托管平台、执行 Git 命令或创建检出目录。评审面板通过面板包的 Client 声明加载到 GUI Client；无界面配置保留相同的 Host 读取能力，无须浏览器。

`allowWrites` 显式设为 false。即使另行配置启用写入，GitHub 和 GitLab 当前仍拒绝外部评审写入。读取与工作树操作保留其所属服务的会话权限、限额和取消机制；此 bundle 不添加凭据或权限回退。

## 模型体验

启用 bundle 会注册 `create_worktree`。执行该工具会创建本地分支和检出目录，并改变调用会话的工作目录；bundle 本身绝不执行该工具。评审面板不添加模型消息或自动上下文。

#### KV 缓存影响

工作树工具改变可用工具 schema 集合。仅注册不会添加会话内容。

## 已知限制与后续工作

外部 CLI 的安装和认证由用户负责。大型评审分页和外部评审写入遵循提供方的限制。此 bundle 不会安装 CLI、登录、发布评审、合并请求或删除检出目录。
