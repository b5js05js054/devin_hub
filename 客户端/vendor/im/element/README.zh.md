# @deepseek-ai/satori-element

[English](README.md) | 中文

固定版本的强类型 IM 元素词汇，与底层 `@deepseek-ai/cordis-element` 解析器分开。包名称、版本和 MIT 许可沿用所提供的源码。[IM manifest（元数据清单）](../README.md) 负责记录固定源与本地差异。

## 内容 API

默认导出为 `h`；命名导出包含 `Element`、`Fragment`、`normalize`、`toText`、变体辅助函数和 JSX 运行时。`./jsx-runtime` 与 `./jsx-dev-runtime` 都解析到同一个运行时入口。普通字符串是字面文本，不是 markdown。`normalize` 校验元素属性和内容模型；无效内容会报告其路径。

此包不解析 GFM，也不建立连接。使用独立 markdown 插件展开 `<markdown>` 内容，使用 IM 适配器发布规范化元素。
