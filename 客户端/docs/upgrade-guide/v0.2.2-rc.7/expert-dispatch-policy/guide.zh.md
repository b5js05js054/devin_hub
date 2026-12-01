---
kind: upgrade-guide
description: "专家召唤拒绝未经确认的任务绑定和不支持的权限档案，不再使用放宽后的限制派工。"
---

# 专家召唤拒绝未经确认的任务与权限

[English](guide.md) | 中文

## 变更

内置专家编排器在既有档案无法读取或解析时，拒绝召唤普通专家。此前损坏的档案可能被忽略。档案缺失时仍使用默认策略。在 agentPreset 提供方通道上，显式的 `tools.allow` 白名单（包括空白名单）现在会拒绝普通专家派工，不再降为仅执行 deny 限制。导入的 Claude 专家保留现有的原生工具限制。

可写召唤的任务书显式引用 `T<n>` 任务时，必须能唯一定位任务板、任务为 ready 且没有 owner、依赖已完成，并在专家启动前确认 CAS 认领成功。检查失败返回 `ok: false` 和机器可读的 `refusal`；关闭提示级自动认领不能跳过这些检查。只读、明确的 PM 规划及未绑定任务的召唤保持既有行为。这检查任务板状态，不验证方案批准者的身份。

Windows 任务板现在像 POSIX 任务板一样使用标准库文件锁，不再静默无锁运行。缺少锁后端或 Windows 获取锁失败时，命令会拒绝执行。`TASKBOARD_DISABLE_FLOCK` 的任何非空值仍表示显式关闭锁；需要原子 CAS 时应移除该变量。

## 迁移

1. 重试前修复既有全局或项目 `expert-profiles.json` 文件。agentPreset 通道不支持所需白名单时，选用能执行该白名单的提供方；不要仅为绕过拒绝而删除权限限制。
2. 对实施任务，确保目标任务板可唯一定位，批准方案、完成依赖，并在召唤前让任务处于 ready 且没有 owner 的状态。部分失败后核对 `refusal.claimedTaskIds` 报告的认领；它们不会回滚。仅对真正只读的工作设置 `readOnly: true`，实施工作不要使用此声明。
3. 处理直接拒绝以及批量结果中的每个失败项，不自动重试或改派其他专家。如果 `delivery.truncated` 为 true，先按 `delivery.spill.retrievalHint` 取回完整结果。确认被拒专家没有启动，修复报告的任务或权限问题后，再进行新的已授权尝试。详见[专家编排器参考](../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/README.zh.md)。
