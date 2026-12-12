---
description: "为 Client Slot 组件提供页面媒体查询与移动设备判断。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-responsive

[English](README.md) | 中文

## 概述

通过 `slots.provideRoot` 向所有 Slot 作用域发布 `useMediaQuery(query)` 和 `useMobile()`。它是 Cordis 服务插件，不是样式表，也不引入独立的 React 订阅层。

## 使用本包

在提供 `slots` 的 Client 组合中挂载本包。消费者以 type-only 方式导入 Client 声明并注入 `uiResponsive`；Cordis 保证消费者只在响应式 props 可用时启动。没有配置字段或 Host 服务。

```yaml
- name: '@deepseek-ai/dsh-client-ui-responsive'
```

`useMediaQuery` 返回页面窗口的 CSS 媒体查询结果，结果变化时更新组件。它用于选择渲染结构或行为；纯视觉差异仍放在 CSS 中。服务实例按查询共享一个 `MediaQueryList`。React 取消订阅会移除监听器，卸载提供者会撤回标准 props。

`useMobile()` 在服务存活期间保持不变，识别 Android 和 iOS 手机、平板，包括报告 `MacIntel` 且有多个触点的桌面模式 iPad。视口宽度不等于设备身份；窄桌面仍是桌面。

## 模型体验

无。本浏览器服务不贡献工具、提示词、模型请求、token 消耗或持久 Session 事件。

#### KV Cache 影响

无；本包不构造模型输入。

## 已知限制与暂缓事项

- 媒体查询针对页面窗口而不是单个面板；面板样式使用 CSS 容器查询。
- User-Agent 判断仅覆盖列出的平台，不以宽度或粗指针猜测设备身份。
- 浏览器必须支持 `matchMedia` 和现代 `MediaQueryList` change 事件；非浏览器测试环境需显式提供这些能力。

## 进一步探索

参见 [Web Client 架构](../../../docs/subsystems/web-client.zh.md)和 [Slot 数据源](../ui-slots/README.zh.md)。
