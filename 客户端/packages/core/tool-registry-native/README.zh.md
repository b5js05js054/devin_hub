---
description: "选择原生工具入口，同时保留作用域准入与嵌套定义检查。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-registry-native

[English](README.md) | 中文

## 概述

为挂载作用域安装显式原生根注册表。当前获准的每个工具仍可直接调用；继承的限制与各 Agent 的可用性仍有效。现有 `ctx.tools.get()` 和 `schemas()` 消费者继续检查真实嵌套定义。

## 使用本包

在 `@deepseek-ai/dsh-tools` 之后加载此函数插件。它没有配置字段。

```yaml
- name: '@deepseek-ai/dsh-tool-registry-native'
```

每个作用域只接受一个存活根注册表。作用域内的根覆盖祖先根。卸载选定根后，该作用域变为不可用，不回退至权限更宽的注册表；再次执行前需重新加载根。现有 `agent-tool-presentation` 插件保持自身的呈现生命周期。

## 进一步探索

- [工具注册表](../tools/README.zh.md)——冻结的模型步骤定义、准入、执行与旧式检查。
- [工具子系统](../../../docs/subsystems/tools.zh.md)——共享服务词汇。

## 模型体验

### 工具声明

#### 模型看到什么

当前获准的工具各自以原生 schema 呈现。模型步骤保持冻结定义；后续新增或替换的注册等到下一步骤生效。

#### Token 影响

Schema 成本与获准的工具定义数量成比例；本插件不增加提示词文本。

#### KV Cache 影响

获准定义不变时保持稳定；后续声明变化可能使 schema 前缀失效。

## 已知限制与延后工作

- 显式根卸载后，不恢复先前根或默认呈现。
- 本插件选择入口，不增加工具权限，也不改变工具实现。
