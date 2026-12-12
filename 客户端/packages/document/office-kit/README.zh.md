---
description: "共享的 Host 文档渲染、转换、重算及临时输出。"
kind: "package-reference"
---

# @deepseek-ai/dsh-office-kit

[English](README.md) | 中文

## 概述

一个 Host 服务负责文档转 PDF 预览、页面或工作表 PNG 渲染、格式转换和工作簿重算。转换和图片操作共享有界准入、源文件容量预留、可复用的 LibreOffice Kit 转换器和内容缓存。PDF 图片可通过子进程提供者使用 Poppler。

## 使用本包

在[文档工具](../tool-document/README.zh.md)旁挂载 `@deepseek-ai/dsh-office-kit`。为现有预览 Remote 调用方保留 [office-to-pdf](../office-to-pdf/README.zh.md)：两服务同时挂载时，适配器将转换委派到本服务；独立旧版部署仍使用原有转换器。

调用方每次请求前都必须授权读取源内容，包括缓存命中，然后提供不透明源标识、版本、可选字节数及延迟执行的有界读取。源变化会以 `source-changed` 失败。`convert` 返回调用方拥有的 PDF 字节；`renderImages` 返回按顺序排列的 PNG 字节及页码、工作表或区域位置。`convertTo` 和 `recalculate` 返回私有 Host 输出路径，不覆盖输入，也不写入工作区文件。失败使用 `OfficeKitError`；取消以其原因拒绝。

| 设置 | 默认值 | 含义 |
|---|---|---|
| `maxConcurrentConversions` | `2` | 共享的活动操作上限。 |
| `maxInputBytes` / `maxOutputBytes` | `50 MiB` / `100 MiB` | 完整源文件和输出上限。 |
| `maxQueuedJobs` / `maxReaders` | `8` / `32` | 仅存元数据的队列和等待读取者上限。 |
| `maxSourceBytes` | `100 MiB` | 源容量预留；必须覆盖 `maxInputBytes`。 |
| `maxCachedEntries` / `maxCachedBytes` | `8` / `128 MiB` | 最近最少使用的输出保留上限。 |
| `outputDirectory` | `$DSH_HOME/office-kit/outputs` | 绝对路径的私有输出根目录。 |
| `outputRetentionMs` / `maxOutputStoreBytes` | `86400000` / `512 MiB` | 文件保留时间和总保留字节数。 |
| `timeoutMs` | `60000` | 引擎执行期限，不包含排队。 |
| `renderers` | `{ office: [libreoffice], pdf: [poppler, libreoffice] }` | 非空且不重复的渲染器顺序；Office 不允许 Poppler。 |
| `poppler` | `{ pdftoppm: pdftoppm, pdfinfo: pdfinfo }` | 由子进程提供者解析的可执行文件。 |

字体和归档设置遵循已安装的 LibreOffice Kit `0.2.4` API。绝对路径的 `fontDirectories` 和显式 `fontFallbacks` 替换 Kit 默认值。请求的字体优先，渲染可以报告被替换的字体族。

## 原生只读文档

`openDocument` 通过已安装 Kit 的 `/editor` 入口消费调用方已授权的 DOCX/XLSX/PPTX 字节。它显式传入 `writable: false`，并以 `invalid-request` 拒绝 `writable: true`；既有转换器方法保持不变。可选渲染设置和单文档上限覆盖提供者的字体及归档设置；引擎解析仍以该 Kit 安装为锚，包括 Desktop 解包的原生包。返回文档保留原生选区、导航、视口、工作表/幻灯片及演示 API，但此预览提供者不启用编辑或快照。

每个调用方关闭自己的文档，以等待进程退出和私有目录清理。调用方取消作用于整个文档生命周期。提供者 dispose 会取消待完成的打开及活动文档，等待晚到的打开结果，并在拒绝前关闭晚到结果。引擎打开失败原样传播；缺失编辑器以 `unavailable` 拒绝，修复安装后可重试。此操作没有转换队列或缓存；原生视图所有者自行限制并发文档数。

## 所有权和取消

读取字节前先准入。未知大小的源预留完整输入上限。缓存标识包括提供者世代、扩展名、操作参数、渲染器及源摘要；每个读取者获得独立缓冲区。前台工作优先于推测性后台工作。最后一个读取者取消共享工作；源预留一直保持到引擎及临时目录清理结束。提供者 dispose（资源释放）会取消读取者、等待操作、释放转换器并删除保留输出。

每个转换文件在其所有者下有独立目录。文件在保留期到期、按最旧优先进行字节淘汰、所有者 Session 释放或提供者释放时删除。删除失败会记日志，仍计入字节预算，并在之后重试。启动清理只扫描名称符合存储生成的所有者及 UUID 格式、且已过期的真实目录；其他路径、链接和目录联接保持不变。

PDF 渲染在队列准入前选择首个可用的配置后端。仅不可用时才允许选择其他后端；操作失败不会触发第二次渲染。显式 `renderer` 不会回退。Poppler 通过 stdin 接收 PDF，输出有界 PNG 流；取消和超时会终止并等待子进程。选择页数超过图片上限会拒绝，而不是截断。

## 模型体验

通过[文档工具](../tool-document/README.zh.md)间接影响模型，模型可见结果由该包负责。本服务不创建提示词、工具或 Session 事件。

#### KV Cache 影响

无；本服务不修改模型请求。

## 已知限制与延后工作

- 引擎保真度和 native/WASM 安装由 LibreOffice Kit 负责；本提供者不安装引擎，也不搜索系统 LibreOffice。交互预览要求匹配的原生 Kit 引擎和 Desktop GPU 传输；Linux 转换支持不代表原生预览支持。
- 排队时间不计入 `timeoutMs`；上限约束拥有的载荷，不约束引擎 RSS。
- Poppler 为可选能力，使用现有子进程服务运行，不在 shell 沙箱内。页面像素上限在栅格化后检查。
- 临时输出路径要求本地执行环境；消费者必须将保留文件复制到最终位置。
- 现有浏览器 Remote 调用仍使用 `officeToPdf`；本服务不新增生成的 Remote 描述符。
