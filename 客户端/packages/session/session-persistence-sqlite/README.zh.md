---
description: "可选的逐事件行 SQLite 会话后端，保留 JSONL 导入源并独占写入。"
kind: "package-reference"
---

# @deepseek-ai/dsh-session-persistence-sqlite

[English](README.md) | 中文

## 摘要

显式选择此提供方来替代默认 JSONL 提供方。它实现现有[会话持久化服务](../session-persistence/README.zh.md)，将每个事件存储为一个 SQL 行，并在首次打开时从已有 JSONL 导入会话，不修改、移动或删除源文件。出厂默认仍为 JSONL。

## 使用本包

停用 JSONL 提供方配置项，再在同一根目录挂载此提供方；不要在同一持久化服务域同时挂载两者。

```yaml
- name: '@deepseek-ai/dsh-session-persistence-sqlite'
  config:
    root: /absolute/session-root
    compression: none
    listConcurrency: 3
    busyTimeoutMs: 5000
```

`root` 必填。`compression` 选择已有 JSONL 编码，默认为 `zstd`，必须匹配源根目录；SQLite 事件仍为 JSON 文本。`listConcurrency` 限制旧格式读取方的并发，默认为 3，必须为正数。`busyTimeoutMs` 限制 SQLite 锁争用等待，默认为 5000，接受 0–60000。后端只解析一次根目录，进程工作目录后续变化不会重定向存储。

### 存储与兼容性

数据库位于 `<root>/.sqlite/sessions.v4.sqlite`。会话格式保持 V4，独立的本地事件行 `SCHEMA_VERSION` 从 1 开始，并有自己的 application id。它不是上游 Segment schema 3，两者数据库不能互开。外来 application id、不支持的 schema、缺失必需表或更高的规范会话 generation 都会在任何替换前被拒绝。不会为恢复错误而覆盖已有数据库、源 JSONL generation 或未知文件。SQLite 会话损坏时不回退到较旧 JSONL 前缀。

每个会话持有一个与 JSONL 产物目录共享、由内核拥有的独占写入租约。已导入 SQLite 历史的读取方可与该写入方共存。首次 JSONL 导入短暂获取同一个租约，通过现有 JSONL 只读句柄读取、验证完整日志，并在一个事务中提交头信息与事件行。提交前取消不会留下已导入会话。`stat` 和 `list` 观察旧格式头信息，不导入事件正文。SQLite 导入保留源字节与继承分界。切换配置的提供方前应停止旧 JSONL 写入进程，独立旧进程不读取 SQLite 路由。

### SQL 检查

使用 SQLite 客户端以只读方式打开数据库。`events` 暴露 `session_id`、`seq`、`type`、`time`、`data` 和完整 `event` JSON，主键为 `(session_id, seq)`。`session_events`、`session_summary`、`session_llm_calls`、`session_tool_calls`、`session_tool_results` 与 `session_compactions` 是读取视图。产品读取应使用 Session 句柄以执行必需事件与损坏检查。数据库拒绝更新和删除事件。

```sql
SELECT seq, type, data FROM session_events WHERE session_id = ? ORDER BY seq;
SELECT type, count(*) FROM events WHERE session_id = ? GROUP BY type;
```

### 持久性与清理

新建会话在首次非空追加或显式刷新前仅对其提供方可见；关闭未物化的创建句柄会移除待写注册。追加先验证无损 JSON 与序号连续性，再进入原子事务；读取拒绝未知的必需事件类型。WAL 和 FULL synchronous 模式保留已提交事件前缀。实时 Session 事件、显式追加、刷新与关闭共享一个句柄队列。实时写入失败会保留未提交缓冲，警告给出会话身份，并要求所有方执行显式检查点。如果无法确认回滚，提供方会以原始的结果未知错误拒绝后续读写；重新打开前应停止提供方并检查数据库。提供方卸载期间，路由与存储保持可用，直到注入消费方完成清理；随后等待已接受的打开操作、关闭句柄、释放内核租约，再关闭数据库。应停止所有写入方后备份数据库，包含仍存在的 WAL 文件。

## 模型体验

### 持久历史

#### 模型看到的内容

与 JSONL 相同的 Session 事件和确定性消费方投影。选择 SQLite 不添加模型请求、提示词或工具 schema。

#### Token 影响

不直接增加 token，导入不改变持久事件内容。

#### KV Cache 影响

导入保留事件顺序和较早消息内容。后端选择不替换请求前缀。

## 已知限制与后续工作

- 本地事件行 schema 1 不打开上游 Segment schema 3，也不宣称具备其祖先共享、冷归档或自动替换损坏存储功能。
- 现有 JSONL 进程不识别 SQLite 路由；切换提供方前应停止它们。导入遇到其写入租约会拒绝，不夺取所有权。
- SQL 检查仅用于读取；本提供方不暴露删除、压缩存储或 schema 升级。
- 没有前后对照测量时，不宣称性能或内存提升。
