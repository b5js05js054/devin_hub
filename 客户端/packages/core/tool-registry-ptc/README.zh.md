---
description: "选择受守卫的 run_code 入口，同时保留作用域绑定、规范结果与嵌套定义检查。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-registry-ptc

[English](README.md) | 中文

## 概述

使用现有受守卫的 `run_code` 执行器安装显式 PTC 根注册表。模型直接调用 `run_code`，通过生成的程序绑定调用获准工具。原生策略、取消、子分派日志、规范 JSON 结果与图片处理仍由 `dsh-tools` 负责。

## 使用本包

在提供 `tools`、`systemPrompt` 和受支持 `ptcRuntime` 服务的组合中加载此函数插件。它没有配置字段。

```yaml
- name: '@deepseek-ai/dsh-tool-registry-ptc'
```

本插件为现有 `ctx.tools.get()` 和 `schemas()` 消费者保留真实终端工具定义。直接调用终端工具会被拒绝；生成的绑定仍执行当前作用域限制与可用性检查。显式返回的无损 JSON 程序值仍作为规范输出。运行时语法与内存保留由所选提供方决定，而非本根注册表。

每个作用域只接受一个存活根注册表。卸载其 PTC 根后，该作用域变为不可用，不扩展为原生入口。再次执行前需重新加载根。现有 `agent-tool-presentation` 插件保持自身的呈现生命周期。

## 进一步探索

- [工具注册表](../tools/README.zh.md#ptc-mode)——受守卫调用桥、生成绑定、输出与嵌套策略。
- [Node 运行时](../../ptc-runtime/ptc-runtime-node/README.zh.md)——作用域 REPL、Script 语法、输出预算与内存生命周期。
- [工具子系统](../../../docs/subsystems/tools.zh.md)——共享服务词汇。

## 模型体验

### 程序入口

#### 模型看到什么

只有 `run_code` schema、直接调用限制以及当前获准绑定的生成声明。每个模型步骤冻结其嵌套调用所使用的同一组定义。

#### Token 影响

一个传输 schema 加生成的 SDK 文本代替多个终端工具 schema；这不保证 token 更少。

#### KV Cache 影响

入口 schema、运行时指令与绑定定义不变时保持稳定。

## 已知限制与延后工作

- 本插件仅提供现有 `run_code` 根；不公开任意程序入口名或独立绑定目录。
- 根卸载后阻止执行，直到挂载替代根；绝不提供原生回退。
- 保留的运行时对象仅存在于进程中，不序列化进入 Session 持久化。
