# @deepseek-ai/cordis-plugin-im-markdown

[English](README.md) | 中文

固定版本的 Cordis 函数插件，向 `satori` 服务贡献 `<markdown>` 渲染器。保留原有 IM 包版本和 MIT 许可。[IM manifest（元数据清单）](../README.md) 负责记录固定源与本地差异。

## 渲染与生命周期

通过 Loader 加载包命名空间；入口没有默认导出。`inject` 要求 `satori`，因此插件会等待该服务出现。所属 fiber 通过 `ctx.effect` 注册贡献；dispose（资源释放）会撤回渲染器，不会销毁机器人。模式显式注册的处理器优先。未加载此贡献时，core 将 markdown 源码作为字面文本渲染。

`markdown(content)` 创建元素。`fromMarkdown` 将 GFM 转换为强类型元素；用户编写的标记不能创建交互控件或内部渲染指令。追加流的中间状态仅渲染已稳定的块，最终状态与可编辑状态渲染全部源码。此包不登录账号，也不发起外部请求。
