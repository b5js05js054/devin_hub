# @deepseek-ai/dsh-experimental-forge

[English](README.md) | 中文

## 概述

可选的代码托管注册表，用于校验过的 PR（Pull Request）和 MR 读取及本地 Git 检查。加载时不登录、不轮询，也不发帖。

## 使用此包

与 subprocess、sandbox、sandbox policy 和 working-directory 提供者一起挂载。提供者插件显式注册服务的主机。HTTPS 地址仅由当前注册的提供者解析；移除提供者不会把读取重定向到别处。

`./types` 入口导出与提供者无关的请求和结果声明，不加载 Host 服务。

`read` 返回状态、检查、统一 diff 和讨论。提供者在读取前后比较 head，修订变化时拒绝结果。正文保持为不可信 Markdown 源码。`local` 读取当前分支、状态和工作树 diff，不切换检出或修改文件。

命令通过托管 subprocess 提供者使用字面 argv，保留 Session 文件策略，等待进程清理，禁用交互提示和 Git 延迟抓取，并在输出超限时失败而非静默截断。`timeoutMs`、`graceMs`、`maxOutputBytes` 和 `gitCommand` 配置相应限制。

`allowWrites` 默认为 false。禁用的写入在执行命令前失败。不进行自动重试；调用方必须把失败的外部修改视为可能结果未知。

## 模型体验

注册表不声明模型工具或自动上下文。可选 UI 消费者仅在用户操作后读取数据。

#### KV 缓存影响

没有面向模型的消费者时无影响。

## 已知限制与延期工作

外部写入适配器、大型审查的分页及已安装 CLI（命令行界面）的鉴权检查需要提供者另行支持。凭据归用户所有；此包从不登录。
