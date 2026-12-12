---
description: "以只读引用向浏览器提供明确公开的 Host volatile 配置。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-config

[English](README.md) | 中文

## 概述

本包拥有浏览器同步插件配置的类型。Client Modules 负责投影、传输数据及激活生命周期；本包不另行安装配置服务。

## 使用本包

通过 Host schema 声明共享 Config。未声明自身 Config schema 的客户端入口通过 `apply(ctx, config)` 接收 `SyncedConfig<Config>`。仅标记 `volatile()` 的 Host 顶层字段具备同步资格。Host 在发布前删除 secret 字段及未声明的嵌套属性。普通字段绝不下发到浏览器。

每个字段支持 `get()`、`getSnapshot()` 及 `subscribe()`。保留引用，而非捕获的值。快照只读，在值未变化时保持引用身份；同次更新的所有变化字段先提交，再通知任何订阅者。缺失字段读取为 `undefined`，包括 secret 字段、不可用的 Host 值及 schema 版本差异。将裸可观察对象注入由渲染器负责的 `hooks` 分区，不在业务组件中实现订阅。

`ctx.config.resolveConfigByPackage<Config>(packageName)` 返回当前激活的只读 Config，无激活时返回 `undefined`。激活在开始卸载时停止接收更新。后继激活接收新的 Config 对象。

## 授权

公开图及未标明身份的首页注入仅含安全的 schema 默认值。只有携带已认证 owner 身份调用 `ClientModuleRegistry.graphForPrincipal()` 才可包含 Host 有效值。非 owner 身份（包括 expert 和白岚客户端）仅接收默认值。承载方必须在首次发布和每次实时图更新时使用已认证身份；本包绝不将未分类请求提升为 owner。

## 模型体验

无；浏览器配置不增加工具、提示词、会话事件或 token。

#### KV Cache 影响

无；本包不构造模型请求。

## 已知限制与后续工作

仅同步 schema 已声明且与 JSON 兼容的 volatile 值。未知或不透明的对象 schema 不代表允许序列化任意 Host 数据。客户端入口若具有自身 Config schema，不得同时消费非空同步配置。跨进程配置写入及持久化不属于本只读 API。
