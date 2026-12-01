---
kind: upgrade-guide
description: "桌面专家工具文本改为包含实际执行设置和有界交付信息的 JSON。"
---

# 按 JSON 读取桌面专家结果

[English](guide.md) | 中文

## 变更

桌面内置专家工具的成功结果改为 JSON，不再使用专家名称标题加正文的文本格式。单专家保留 `expert`、`answer`，批量保留含每位答案或失败的 `results`，并增加实际观察到的子会话执行设置和交付信息。解析旧文本格式的调用方需要调整。已有 Session 日志不会重写，另行安装的社区插件不会被本次变更更新。

## 迁移

1. 将工具文本按 JSON 解析；成功的后台任务同样将 `job_output` 的 `text` 按 JSON 解析。批量结果先检查每项 `ok`，再使用 `answer`，失败项单独报告。
2. 检查 `delivery.truncated`。为 true 时，先按 `delivery.spill.retrievalHint` 读取保存的完整结果，再判断缺少的答案。不要为找回未内联的答案重跑已完成专家。缺少存储或保存失败会明确报错，不会静默截断后宣称成功。
3. `execution` 中的各字段都带观察来源；`null` 与 `unknown` 不代表确认生效的模型设置。报告不保证服务端如何分配思考 token。
4. 默认行为保持不变：原生调用等待结果，PTC 调用返回任务回执。需要明确选择时设置 `background: true` 或 `background: false`。后台调用需要宿主 jobs 与取结果工具。确认返回答案或领取的任务文本是有效 JSON，并含预期专家结果。
