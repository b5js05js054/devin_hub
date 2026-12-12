---
description: "提供引用控件与 Markdown blockquote 展示的插件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-message-quotes

[English](README.md) | 中文

## 概述

`dsh-message-quotes` 在 Client 注册引用控件和转录渲染。消息保留普通 Markdown 文本，无需 quote 元数据或 content 索引。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web bundle 挂载此插件。Client 入口向 `conversation.quote.selection` 注册选区操作，并通过 UserText 规则渲染引用。卸载会移除操作和转录渲染器，不改变输入框草稿或已记录的消息文本。选区按钮使用共享浮层描边与阴影。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[Conversation 输入框](../../client/ui-conversation/README.zh.md)编码引用文本，并拥有共享的 `conversation.quote.preview` Component Factory；插件负责[引用识别与解码](src/client/quote-text.ts)。Quote 预览将正文及已识别的 Session 标签作为纯文本呈现，统一文字样式，不展示 reference chip 装饰。转录将引用旁的空行显示为一个空格，将该处其余的每个换行显示为换行，因此已发送消息保留草稿中的分行。选区是否可操作及关闭由 Conversation 现有主聊天选区适配层负责；引用操作在插入前通过适配层回调重新检查当前 DOM 选区。输入框负责 QuoteNode 编辑和序列化。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Session 包索引](../README.zh.md) — 相关持久化和投影包。
- [Conversation 子系统](../../../docs/subsystems/conversation.zh.md) — 编辑器和对话呈现消费方。

-----

<a id="model-experience"></a>
## 模型体验

### 引用消息文本

#### 模型可见内容

输入框将选中文本作为普通 Markdown blockquote 发送，每行带一个 `> ` 前缀。引用与相邻文本或另一个引用之间的换行由一个空行加上用户在该处输入的换行组成。引用不会触发 Client 引用胶囊或斜杠命令选择；Host 通过普通用户消息路径接收原文。

#### Token 影响

引用文本及其行前缀贡献普通输入 token。

#### KV Cache 影响

该插件不改写历史。消费方将编码文本作为用户内容追加到现有前缀之后。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 识别范围为最多带三个前导空格的显式引用行；不实现 Markdown 懒惰续行或代码围栏解析。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
