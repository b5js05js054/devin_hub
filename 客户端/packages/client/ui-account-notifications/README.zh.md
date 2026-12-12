---
description: "不使用中转凭据的账号通知生命周期。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-account-notifications

[English](README.md) | 中文

## 使用本包

浏览器跟随既有的认证 `remote.account.watch` 流，通过生成的 `getNotifications`、`getNotificationContent` 和 `reportNotificationEvent` 方法读取通知。账号提供方拥有凭据和 Harness API origin，不创建中转账号或凭据。存储授权后立即读取；服务器提供下一次轮询延迟。在成功批次提供延迟前，公开的 volatile 字段 `notificationPollIntervalMs` 用作初始和重试延迟，默认为 600,000 毫秒。缺少生成的账号命名空间时，浏览器展示不可用状态，不发起账号请求。

[Web Client 架构](../../../docs/subsystems/web-client.zh.md)说明插件与 slot 装配。

## 模型体验

读取或校验这些记录不发起模型请求，不增加工具或提示词段落，也不改变会话 KV Cache。额外模型工作必须由用户显式触发，并由其执行器负责。

## 已知限制与延期工作

仅显示前台卡片并允许交互。卡片与视口相交、文档可见且完成绘制帧后上报一次 `displayed`；业务操作上报 `cta_clicked`，打开账号设置但不闭卡。显式关闭只上报 `dismissed`。事件被接受不等于通知已消费，上报失败不会自动重试。后续列表遗漏已显示卡片时，卡片保留到关闭或显示截止时间。切换语言仅刷新内容，不消费或重排卡片；读取失败保留卡片并提供重试。退出账号、替换账号流或卸载插件时丢弃待定回复并清空通知，不上报关闭。父装配必须声明 `settings.launcher.notifications` 并提供账号导航回调。缺少 IntersectionObserver 时卡片仍可操作，但不声称完成了可见绘制帧。
