---
description: "为每个工具执行树一次解析成对的文件与命令能力，不替换 Host 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-execution-world

[English](README.md) | 中文

## 概述

普通工具守卫允许调用后，`executionWorlds` 同步捕获一次执行选择。只有消费者调用 `resolve(exec)` 时才打开选中世界并验证目录。无关工具不执行文件系统 I/O。

## 使用本包

与 `tools`、`fs` 和 `workingDirectory` 一起挂载本服务。文件系统工具及单次 Bash、PowerShell 工具依赖它。没有选择 provider 时，捕获现有文件系统、可选 shell、Session 目录及常驻沙箱策略。无 Agent 的调用保留各 provider 的默认目录。

可选的选择所有者注册一个同步捕获函数。返回 `undefined` 表示没有显式选择；返回懒解析函数则将该选择固定到根执行。打开失败或选中能力缺失时拒绝执行，不回退到 Host。Provider 注册属于调用插件的 effect，不能静默相互替换。

根执行拥有运行时签发的不透明 token。嵌套执行继承仍存活父执行的选择和解析 promise，包括 Host `run_code` 程序中的调用。后续选择变更只影响后续根调用，不影响等待中的叶子调用。已结束或未知 token 不能重新打开执行。本服务不替换 `ctx.fs`、`ctx.shell`、工具定义或工具守卫。

选中 provider 提供同一路径命名空间及同世界的沙箱策略。远端选择必须通过文件系统的真实 Host 路径映射来转换原工作区根目录；切换目录不代表有权扩大该根目录。修改类消费者将捕获的策略传给执行器。单次授权继续通过各工具已有的审批流程。

默认世界还会捕获可选的 `terminal` 能力：shell 发现、可执行文件查找、PTY 分配、可选限制及常驻策略复查均同步绑定同一组 provider。每个绑定调用检查捕获的 provider 生命周期，移除后以 `WORLD_PROVIDER_UNAVAILABLE` 失败，不采用替代 provider。可见终端后端将它与世界的文件系统、目录和启动策略一起消费。显式选中的世界若缺少此能力，即使共享默认文件系统，也会以 `WORLD_CAPABILITY_UNAVAILABLE` 拒绝；Host 名称或文件系统身份均不授予终端权限。

## 模型体验

### 执行结果

#### 模型可见内容

本服务不增加工具或提示词章节。消费者保留普通结果格式及结构化失败。没有命令执行能力的选中世界不能回退到 Host 运行命令。

#### Token 影响

不增加提示词 token。工具返回内容保留消费者现有的计量方式。

#### KV Cache 影响

不改变稳定系统前缀。选择通知及持久化状态属于可选的选择所有者。

## 已知限制与后续工作

文件系统工具组、单次 Bash 和 PowerShell 工具及可选浏览器面板终端消费本解析器。普通 shell 终端后端、Host 程序、语言服务器、附件及其他消费者保留现有 provider。选中 Host 的 PTY provider 必须显式提供成对终端能力；选择不会迁移现有进程或同步文件。
