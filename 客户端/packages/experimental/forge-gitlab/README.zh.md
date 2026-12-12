# @deepseek-ai/dsh-experimental-forge-gitlab

[English](README.md) | 中文

## 概述

通过用户现有 glab 凭据读取 GitLab Merge Request 的可选提供者。

## 使用此包

与 [Forge 注册表](../forge/README.zh.md) 一起挂载。`command` 配置为非空字面 argv 前缀，`hosts` 配置为显式服务的小写 DNS 主机名。提供者加载时不执行命令、不登录，也不访问网络。

读取包含状态、检查、统一 diff 和审查讨论。返回前再次校验 head 修订，因此 head 变化会报告 `FORGE_STALE`。CLI（命令行界面）输出先解析和校验，再转换为提供者数据。共享注册表负责取消、subprocess 清理、沙箱策略和完整结果限制。

## 模型体验

适配器不新增工具或消息。消费者决定何时读取以及是否将结果加入模型历史。

#### KV 缓存影响

提供者注册没有影响。

## 已知限制与延期工作

提供者不接受大型审查分页或外部审查写入。缺少 CLI、缺少用户鉴权以及网络失败均保留为可见错误；此包从不自动登录。
