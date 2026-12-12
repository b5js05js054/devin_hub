---
description: "由技能启用的文档渲染、转换和重算工具。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-document

[English](README.md) | 中文

## 概述

加载 Office skill（技能）后，从调用方 agent（智能体）的下一模型步骤开始提供 `document_render`、`document_convert` 和 `document_recalculate`。渲染通过附件存储直接返回页面、幻灯片或工作表图片。转换和重算返回临时文件，由模型使用 shell 复制，不覆盖输入，也不写入工作区文件。

## 使用本包

将本插件与工具运行时、文件系统、工作目录服务、Agent 注册表、[Office skill](../../skill/skill-office/README.zh.md) 及 [Office kit](../office-kit/README.zh.md) 一同挂载。服务在执行时读取；服务缺失时返回 `OFFICE_UNAVAILABLE`，不读取文件。渲染还要求附件存储及支持图片输入的模型路由。现有工具和文件系统权限策略仍具有最终约束力。

| 设置 | 默认值 | 含义 |
|---|---|---|
| `activationSkills` | `office` 及六个旧 Office 名称 | 成功的模型、PTC 或用户显式 skill 调用启用三个工具。 |
| `maxImages` | `20` | 返回图片上限，包括工作表分片。 |
| `maxImagePixels` / `maxImageDimension` | `8388608` / `8192` | 单张图片像素及宽高上限。 |
| `maxImageBytes` | `32 MiB` | 完整返回 PNG 字节数上限。 |

输入相对 Agent 工作目录解析。每次调用在缓存查询前读取一个已授权的源字节并复查版本；延迟读取在读取前后再次复查。源读取被拒绝时不能复用之前的缓存结果。渲染采用插件和附件上限中较低者，选择超限时拒绝而非截断。当前请求头，或首次请求前的 Agent 选项，决定模型路由；未知或不支持图片的模态在渲染前拒绝。

Word 转换为 PDF、DOCX、ODT 或 TXT；Excel 转换为 PDF、XLSX、ODS 或 CSV；PowerPoint 转换为 PDF、PPTX 或 ODP。CSV 接受精确工作表名称，多表工作簿由引擎要求指定。重算接受 XLS、XLSX 或 ODS，返回具有刷新公式缓存的 XLSX 或 ODS，但不验证业务逻辑。PDF 仅支持渲染。Poppler 仅接受 PDF；显式选择渲染器不回退。未知参数及错用的选择参数返回 `INVALID_ARGS`。

转换输出属于仍存活的运行时根 Session，因此父 Agent 活跃时，子 Agent 结束不会删除其输出。保留期到期、字节淘汰、根释放或提供者释放都可能删除文件；应及时复制到目标位置。无法读取 Host 输出的远程文件系统会被拒绝。工具不自动注册交付物：复制后的最终文件使用现有交付机制。

## 启用和展示

启用仅限单个 Agent，通过已注册工具的可用性判定检查，保留继承的允许和拒绝限制。skill 加载失败不启用工具。Native 请求头在恢复或 fork 时恢复启用；PTC 请求头仅含 `run_code`，因此 PTC 恢复后必须重新加载 Office skill。用户直接调用发生在本步骤捕获工具之后，因此在下一步骤启用。插件 dispose（资源释放）移除其注册。

Host 展示转换器使用纯通用卡片并带输入位置。持久元数据包含规范输入路径，文件结果还包含临时输出路径。Web 客户端使用现有通用工具展示；本包不新增 Client 渲染器或生成的 UI 注册表。

## 模型体验

### 已启用的文档操作

#### 模型看到什么

启用前不提供文档 schema。启用后包含三个 schema；PTC 以类型化绑定暴露相同调用。渲染添加摘要、每张图片的位置标签及持久图片引用。文件结果给出临时路径并指示模型复制。分类后的服务失败保留原因，映射为稳定 `OFFICE_*` 错误码并提供安全下一步。

#### Token 影响

启用前不提供文档定义；启用后包含三个定义或 PTC 绑定。结果追加有界图片批次或简短文件摘要；图片计费由模型路由负责。

#### KV Cache 影响

Native 启用通过现有请求协调修改工具声明。PTC 启用修改生成的绑定段。现有路由能力决定保留请求前缀或开启新请求序列；结果追加到日志历史。

## 已知限制与延后工作

- 交付转换文件需要 shell 复制；远程执行环境不能读取 Host 临时路径。
- 渲染返回供检查的图片而非 PNG 文件。通用 Web 工具行不新增专用页面图库。
- LibreOffice 解析使用 Host 权限，Poppler 通过现有子进程提供者运行，不在 shell 沙箱内；文件系统读取授权仍适用。
- PTC 启用状态仅保存在进程内，恢复时丢失，除非重新加载 Office skill。
- 保真度、已安装字体、分页及工作簿特性保留遵循 LibreOffice Kit，而非 Microsoft Office。
