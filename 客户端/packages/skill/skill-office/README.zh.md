---
description: "统一的 Office 说明，并保留创作与 CLI 技能名称兼容。"
kind: "package-reference"
---

# @deepseek-ai/dsh-skill-office

[English](README.md) | 中文

## 概述

`office` 是创建、读取、编辑和验证 Word、PowerPoint 及 Excel 文件，渲染文档或 PDF，转换格式及刷新公式缓存的主要工作流。挂载[文档工具](../../document/tool-document/README.zh.md)时，成功加载 skill（技能）会在下一模型步骤启用三个调用。

## 使用本包

在技能注册表与 `dsh-tool-skill` 旁挂载本提供者；为共享渲染、转换及重算挂载文档工具和 [Office kit](../../document/office-kit/README.zh.md)。本提供者仅注册说明。普通技能加载器记录加载内容；PTC 程序必须输出或返回技能结果，才能让模型看到。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `assetRoot` | 包内 `assets/` | 包含技能目录的绝对路径。 |
| `legacySkills` | `false` | 只公开 `office`。设为 `true` 可启用六个旧模型及用户技能名称。 |
| `node` | Host Node.js | 旧 CLI（命令行界面）工作流使用的独立 Node 程序；打包载体显式提供。 |
| `cli` | 已安装 Kit CLI | 旧 CLI 入口的绝对路径；`false` 显式禁用旧 CLI 说明。 |

设置 `legacySkills: true` 时保留 `office-docx`、`office-pptx`、`office-xlsx`、`office-render`、`office-recalculate` 和 `office-export-pdf`。其现有文件、说明、资源路径、直接调用及配置的 CLI 执行保持可用。禁用旧名称影响发现和加载，不影响包内发布的文件。统一入口使用文档工具；旧操作入口为使用该 API 的部署保留显式 CLI 工作流。

选中的资源无效时，注册在发布任何候选项之前失败。设置 `legacySkills: false` 时只要求 `office` 资源。CLI 路径仅在加载旧操作技能时解析和校验；加载 `office` 不要求独立 Node 程序或 CLI。旧 CLI 命令的审批、沙箱和输出管理仍由 shell 负责。资源和执行器必须位于同一主机。

## 模型体验

### 技能目录和已加载说明

#### 模型看到什么

初始目录仅包含技能摘要。完整内容按需加载，并通过现有 Session 历史保留。统一入口提供创作注意事项、原文件保留要求及下一步骤文档工具说明。默认目录只保留 `office`；显式旧兼容保留七个摘要。加载本提供者不会创建新请求、工具或文件。

#### Token 影响

默认目录保留一个摘要；`legacySkills: true` 为兼容保留七个。加载正文只增加所选说明，不发起独立模型请求。

#### KV Cache 影响

已加载的技能结果追加到历史。文档工具启用及请求协调由文档工具包负责，而非本提供者。

## 已知限制与延后工作

- 旧名称调用要求显式 `legacySkills: true`；其发布资源和 CLI 工作流仍可用。
- 保留已加载说明并不保证 PTC 工具启用在恢复后保留；调用缺失时重新加载 `office`。
- 创作库不能渲染页面或计算公式。渲染保真度及公式缓存要求配置文档服务，或使用显式旧 CLI 工作流。
- 本提供者不安装 Python 库、LibreOffice Kit 引擎或替代渲染器，也不自行验证生成文档。
