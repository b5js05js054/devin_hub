# Vendored IM packages

[English](README.md) | 中文

六个 IM 包固定到所提供的 `dsh-v0.2.3-alpha.4` 源码快照，不改成 DSH 业务包版本。每包保留 MIT 许可与导出子路径。Satori 衍生实现为重写代码，不是逐字复制的 Satori；Telegram 由快照维护。[原始 I1–I16 日志](UPSTREAM.md) 按字节原样保留。

## Manifest

| 目录 | npm 名称 | 固定 manifest 版本 | 源码基础 |
|---|---|---|---|
| `core/` | `@deepseek-ai/cordis-plugin-im-core` | 5.0.1-alpha.3 | Satori core |
| `element/` | `@deepseek-ai/satori-element` | 4.0.1-alpha.3 | Satori element |
| `markdown/` | `@deepseek-ai/cordis-plugin-im-markdown` | 4.0.1-alpha.3 | Satori element markdown，独立插件 |
| `adapter-lark/` | `@deepseek-ai/cordis-plugin-im-adapter-lark` | 4.0.1-alpha.3 | Satori Lark 重写 |
| `adapter-qq/` | `@deepseek-ai/cordis-plugin-im-adapter-qq` | 4.0.1-alpha.3 | Satori QQ 重新移植 |
| `adapter-telegram/` | `@deepseek-ai/cordis-plugin-im-adapter-telegram` | 4.0.1-alpha.3 | 快照自有 MTProto 适配器 |

五个 Satori 衍生包保留 <https://github.com/satorijs/satori> 的固定源提交 `662c3daff128b4b610ebbc393bac388679e60010`。原表记录上游基础版本；本表记录实际快照包版本。[精确源码指纹](source-fingerprints.json) 标识所提供的字节；外层客户端 Git HEAD 不是独立的 alpha.4 源码提交。

新增依赖闭包包含 [Cordis element](../element/README.md)、[HTTP](../http/README.md) 和[文件获取](../fetch-file/README.md)。它们各自的固定源记录在[根 vendor manifest（元数据清单）](../README.md)。此次导入不修改已有 vendor 源码。

## 本地修改

I1–I16 保留在原始日志中。客户端专有改动从 I17 起使用后续编号，列出每个修改源码、兼容原因、移除条件和验证方式。本地文件发生差异时，原始指纹不变。

- **I17 · Cordis rc7 根上下文**：`core/src/session.ts` 读取 `bot.ctx.root`，而不是快照中 rc12 的 `bot.ctx[Context.root]`；`Context` 改为仅类型导入，`app` 的 JSDoc 明确 rc7 API。不改变 Session 或机器人身份语义。客户端升级到快照的 Core API 后可移除。通过真实 Loader 的适配器激活、接收根上下文身份和观察器注销验证。

- **I18 · QQ golden 文件 URL**：`adapter-qq/tests/mount.ts` 使用 `fileURLToPath`，替代 `.pathname` 和盘符前缀剥离，使未修改的语料 fixture 能在 Windows 及非 ASCII 工作区路径解析。不重新生成 golden，不修改适配器源码。固定源采用可移植 URL 解码后可移除。通过文本、markdown 和键盘语料测试验证。

## 同步流程

先比较固定源与记录的哈希。保留全部已有 vendor 补丁、发布不确定性与等待接收语义；将相关上游修改移植到重写模块，而不是整包替换。每次源码修改都要更新此日志与根 manifest。

[Lead 接线资料](lead-wiring.json) 列出 workspace 模式、源码别名、Host 引用、导出和直接依赖。Core 运行时与 `./testing` 必须保留同一个共享模块身份。仅复制源码、离线测试及 fixture（测试前置数据）、manifest、tsconfig、必要打包覆盖配置、文档和许可。不纳入生成的 `lib`、依赖和 Telegram 真实登录/发送脚本。
