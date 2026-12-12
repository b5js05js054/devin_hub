---
description: "Host Office 转换和可复用 PDF 结果的包索引。"
kind: "package-group"
---

# document/ — Office 转换

[English](README.md) | 中文

## 摘要

在宿主上将已授权的 Office 文件转换为可复用的 PDF。共享服务使用 LibreOffice kit 执行转换。声明了原生引擎的目标使用原生引擎，其余目标使用 Node WASM。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

每个包负责自身配置和生命周期规则；子系统参考描述共享转换操作。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [office-kit](office-kit/README.zh.md) | 共享渲染、转换、重算、准入、缓存和临时输出 | `ctx.officeKit` |
| [tool-document](tool-document/README.zh.md) | 由技能启用的文档工具，使用现有文件系统授权和通用展示 | — |
| [office-to-pdf](office-to-pdf/README.zh.md) | 兼容预览 Remote API，挂载 Office kit 时委派到该服务 | `ctx.officeToPdf` |

-----

<a id="related-documentation"></a>
## 相关文档

消费者负责源文件授权与展示。

- [文档转换](../../docs/subsystems/office-to-pdf.zh.md) — 共享操作和生成的服务参考。
- [独立 kit 所有权](../../.agents/notes/implemented/architecture/2026-09-14-independent-libreoffice-kit.zh.md) — 引擎分发与应用集成。
- [工作区文件](../api/workspace-files/README.zh.md) — 已授权的有界源文件读取。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
