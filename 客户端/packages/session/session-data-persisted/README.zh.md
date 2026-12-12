---
description: "通过挂载的持久化提供方打开不可变会话数据或独占写入句柄。"
kind: "package-reference"
---

# @deepseek-ai/dsh-session-data-persisted

[English](README.md) | 中文

## 摘要

本提供方基于[会话持久化服务](../session-persistence/README.zh.md)提供 `ctx.sessionData`，与现有 Session 存储及持久化后端一起挂载。它不替换 JSONL、不改变会话格式版本、不创建 agent（智能体），也不发布 Session。[数据 API](../../core/session-data/README.zh.md)定义读取与求值语义。

## 使用本包

```yaml
- name: '@deepseek-ai/dsh-session-data-persisted'
```

`create(header, options?)` 在打开持久化写入句柄前验证完整头信息、初始事件和继承分界。没有持久化服务时创建纯内存数据。`open(id, { mode: 'read', signal? })` 打开读取句柄、捕获并验证事件、关闭句柄，然后返回快照。中断轮次的闭合事件仅存在于该快照中，`persistedEventCount` 不包含它们。读取方不长期持有写入所有权，也不修改源字节。缺少持久化服务或会话时，以 `SessionPersistenceNotFoundError` 拒绝。

`open(id, { mode: 'write', signal? })` 拥有一个写入句柄，并缓冲已验证的中断轮次闭合事件。使用 `Session.fromData(data, { mode: 'restore' })` 构造未改变名义身份的类，在进入存储前刷新数据，再让后端路由实时 Session 事件。数据刷新只追加其尚未写入的前缀，并等待句柄持久性屏障；实时路由开始后，不要再次刷新同一前缀。清理时等待最终 Session 检查点与 `data.close()`。关闭是幂等的，不使已有只读视图失效。验证失败以 `SessionDataCorruptError` 和代码 `SESSION_DATA_CORRUPT` 拒绝；打开失败时的清理错误会一起报告，不隐藏。

## 模型体验

### 重开的历史

#### 模型看到的内容

打开数据不发送请求。Session 消费方从存储事件与现有确定性的中断轮次恢复事件派生历史。

#### Token 影响

不直接增加 token；后续恢复请求保留记录的历史。

#### KV Cache 影响

提供方保留事件顺序，不改写较早模型内容。只读检查不改变存储前缀。

## 已知限制与后续工作

- 捕获的所有事件保留在内存中。视图保留与对话折叠由对应 UI 所有方负责。
- agent 构造是独立生命周期操作；仅挂载此提供方不迁移现有 agent 调用方。
- 可写数据必须由其生命周期所有方关闭，发布必须遵守进入前刷新的顺序。
