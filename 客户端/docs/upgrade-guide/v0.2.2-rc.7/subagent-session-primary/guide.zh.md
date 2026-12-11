---
kind: upgrade-guide
description: "新 Session 的智能 subagent 路由改为继承当前主 Session 模型，不再使用单独配置的主力模型。"
---

# 智能 subagent 主力模型继承

[English](guide.md) | 中文

## 变更

新的智能路由 Session 使用主 Session 当前的提供方／模型处理主力工作。部署设置中的旧 `smartRouting.primaryModel` 路由不再为新 Session 指定单独主力。已有记录策略中的精确主力路由及已有子级恢复保持已记录行为。

Plugins 设置卡只读显示主力规则，并提供一个轻量选择器。选择轻量路由时在同一次保存中授权。手工模型授权保留在高级设置中。

## 迁移

1. 打开**插件 → 子智能体**，开启自动路由，选择轻量模型并保存。设置卡写入 `smartRouting.primaryModel: session`，无需单独选择主力。
2. 若由部署管理设置，将 `subagent-model-selection-settings.smartRouting.primaryModel` 设置为 `session` 或省略。保留 `enabled: true`、`smartRouting.enabled: true`，并将精确 `lightweightModel` 路由保留在 `allowedModels` 中。旧主力对象仍可作为兼容设置读取，但新根会将其规范为 `session`。
3. 开启新的主 Session 使用新策略。每次委派开始时，主力子级跟随主 Session 已选择的模型，包括之后的模型切换。已启动子级保持自己的模型。
4. 升级所有恢复这些新日志的进程。要求主力为对象的读取器会拒绝新的 `session` 规则；不要将这类 Session 降级。
