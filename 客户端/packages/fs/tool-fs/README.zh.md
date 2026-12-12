---
description: "面向模型的文件、图像与 Jupyter 笔记本工具，供组合或排查 agent 文件系统访问的用户与维护者使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-fs

[English](README.md) | 中文

## 概述

使用 `dsh-tool-fs` 可让模型带行号读取 UTF-8 文件、读取受支持的图片、创建或原子地替换文件，执行字面量编辑，并读取或编辑 Jupyter 笔记本单元格。添加 `dsh-fs-observation-policy` 可要求先读取目标。笔记本编辑还会检查准备此次编辑时读取的文件版本。图片读取需要持久附件存储和支持图片输入的路由模型。glob 或 grep 搜索请选择同级的发现工具包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与现有文件系统和工作目录服务一起挂载 `dsh-execution-world`。每次调用通过 `executionWorlds` 解析捕获的文件系统与目录；没有显式选择时，相对路径仍使用 Session 当前工作目录。嵌套调用继承根执行的选择，provider 失败绝不回退到 Host 文件。每次读取、修改、观察与规范化 `fs.processPath` 结果均使用同一文件系统。切换目录不改变沙箱权限根目录；选中的受限 provider 接收捕获的常驻策略，升级权限仍受组合已公布的字段及已有审批流程限制。

在 `ctx.fs` 后端之后挂载工具，并在需要先读后写/编辑行为时挂载策略插件。模型随后获得带行号的读取、原子的写入与编辑，以及——挂载附件存储时——图像读取；每个结果都有上限，失败携带稳定错误码与恢复指令。

### 最小组合

一个后端、策略插件，然后是工具；附件存储为可选，用于启用 `read_image`。

```yaml
- name: '@deepseek-ai/dsh-fs-local'
- name: '@deepseek-ai/dsh-fs-observation-policy'
- name: '@deepseek-ai/dsh-execution-world'
- name: '@deepseek-ai/dsh-tool-fs'
```

省略策略插件时，`write` 和字面量 `edit` 直接调用提供方，不校验先前的观察版本。加载这些工具的部署也应加载该插件，从而提供写入/编辑前读取行为。`read_image` 只在持久 `ctx.attachments` 服务已挂载时注册；执行时还拒绝确切模型未声明图像输入的路由，因此文本路由的持久历史不会出现图像块。

### 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `read` | `file_path`、`offset?`、`limit?` | 带行号的 UTF-8 内容与分页 footer；`offset` 从 1 开始，`limit` 默认为配置的 `readLimit`，上限也为该值 |
| `notebook_read` | `file_path`、`offset?`、`limit?` | 有界历史单元格源码与文本/错误输出；`offset` 从零开始，默认及最大单元格数由 `readLimit` 决定；不执行单元格 |
| `read_image` | `file_path` | 读取并持久保存 PNG/JPEG/WebP/GIF 源图；无扩展名路径（包括规范化附件对象路径）按文件签名识别格式；规范化可在下一次模型请求前缩小图片，因此模型无需先创建缩略图 |
| `write` | `file_path`、`content` | 创建或完整替换文件；有策略插件时，覆盖要求先在未变版本上执行 `read`，创建不需要 |
| `edit` | `file_path`、`old_string`、`new_string`、`replace_all?` | 字面量替换，除非 `replace_all` 为 true 否则要求唯一匹配；有策略插件时，要求先执行 `read` 且文件未变 |

`notebook_read` 返回每个单元格的索引、可选 ID、类型、源码与已存储的代码执行计数，以及 stdout/stderr、纯文本结果和错误文本。已存储输出可能陈旧；读取不会执行单元格。富数据只返回 MIME 类型及编码后的字节数；不返回笔记本元数据或 base64。源码和输出文本总量各受 `readMaxLineLength` 限制；`readMaxBytes` 包含规范 JSON、渲染内容、元数据及包装字段。过大内容会被截断并标记，结果提供下一个单元格的续读偏移；预算连最小单元格都容纳不下时返回 `FS_TOO_LARGE`。即使提供方未给出大小，整个文件也必须能容纳于 `readStreamMinSize`。成功记录观察之前会校验严格 v4 JSON、单元格标识、UTF-8 和代码输出字段；读取期间版本变化会按陈旧错误失败。成功的有界分页读取可以授权同一版本的 `notebook_edit`。

`notebook_edit` 接受 `file_path`、`edit_mode`（`insert`、`replace` 或 `delete`）以及 `cell_id` 和从零开始的 `cell_index` 中的一项。可在选中的单元格前插入，或将索引设为单元格数量以追加。插入时传 `cell_type`（`code` 或 `markdown`）和 `new_source`。替换时传 `new_source`，默认保留原类型。删除仅需路径、模式和选择器。结果提供受影响单元格的标识和编辑时的索引。

替换单元格时保留其 ID 和元数据。替换代码会清空 `outputs`，并将 `execution_count` 重置为 `null`。替换 Markdown 保留附件。转换类型时移除原类型专有字段。其他单元格、其输出和笔记本元数据保留原 JSON 值。v4.5 及以上版本的新单元格获得唯一 ID。较旧的 v4 笔记本保留原版本，可按位置编辑没有 ID 的单元格。工具不执行单元格。

字段名使用 snake_case，与 Claude Code 和现有 harness 工具 schema 一致。`write` 和 `edit` 的路径描述要求模型先输出 `file_path`，再输出内容或替换字符串；这用于引导流式展示，不强制 JSON 成员顺序。成功返回紧凑信封——读取窗口、图像引用或 `Created file`/`Updated file` 确认——`write`/`edit` 还会派生可回放的 diff 卡片元数据供 UI 展示。

`read` 返回的行独立保存文本。会话历史保留一页结果时，原文件内容或已解码的流数据块仍可被回收。

### 配置

所有键均为可选。`read`、`readImage`、`write` 和 `edit` 开关默认为 `true`；将开关设为 `false` 可省略对应工具及其指导文本。允许关闭全部四个工具。启用 `readImage` 仍需要附件存储和支持图片输入的模型。关闭 `read` 时仍会校验读取上限。

| 键 | 默认值 | 含义 |
|---|---|---|
| `read` | `true` | 注册 `read`、其指导文本及 `notebook_read` |
| `readImage` | `true` | 附件存储挂载时注册 `read_image` |
| `write` | `true` | 注册 `write` 及其指导文本 |
| `edit` | `true` | 启用选定的文本编辑器、其指导文本以及 `notebook_edit` |
| `editTool` | `edit` | 只选一套文本编辑器：`edit` 或 `apply_patch` |
| `readLimit` | `2000` | `read` 的默认及最大行数，或 `notebook_read` 的默认及最大单元格数 |
| `readMaxLineLength` | `2000` | 每行文本，或笔记本每个源码与输出文本总量保留的字符数 |
| `readMaxBytes` | `51200` | 所选文本行的字节上限，或笔记本规范值/渲染/元数据完整结果的上限 |
| `readStreamMinSize` | `10485760` | 文本流式读取阈值；笔记本获取字节的上限（含该值） |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-fs)是每个受支持字段及其 JSDoc 的穷尽式真源。

挂载 `fs-observation-policy` 且关闭 `read` 时，`write` 仍可创建文件，成功写入或编辑会记录本会话后续修改所需的版本。未观察过的已有文件仍受保护；关闭 `read` 不会放宽策略。其他文件系统读取方必须发出 `fs/observed`，已有文件才会成为已观察状态。

### 策略与沙箱行为

`read`、`notebook_read` 与 `read_image` 的路径授权完全由 `ctx.fs` 负责；显式拒绝 `read` 也会拒绝 `notebook_read`。媒体类型声明和文件签名只决定 `read_image` 是否接受该后端返回的字节。

挂载策略插件后，`write`、`edit` 与 `notebook_edit` 从 `fs/*` 意图槽位取得防护，因此未读目标或陈旧观察会以 `FS_NOT_OBSERVED` 或 `FS_STALE_VERSION` 及恢复指令失败。使用施加沙箱限制的后端（`fs-sandbox`）时，这三个工具还会公开 `sandbox_permissions` 与 `justification`；被拒绝的变更返回 `[sandbox: file access denied under <mode> mode]` 标记与同轮次升级提示，获批的重试可以在该次调用中加盖严格更宽的模式。理由字段提示模型使用用户当前提问的语言。

### Codex 补丁编辑

设置 `editTool: apply_patch`，以 `apply_patch` 代替字面量 `edit`；默认仍为 `edit`，不会为现有 Agent 自动同时暴露两套编辑器。`edit: false` 关闭两者，`notebook_edit` 仍跟随 `edit` 开关。显式拒绝 `edit` 或 `write` 的作用域也拒绝补丁执行。

补丁用 `*** Begin Patch` / `*** End Patch` 包围，支持 `Add File`、`Update File`、`Delete File` 以及更新后的 `Move to`。语法与 LF 匹配由 [fs-patch](../fs-patch/README.zh.md) 定义。相对路径使用调用时的会话工作目录；现有文件仍须通过观测策略，内部预检读取不会授权修改。删除复用 `fs/edit-intent`，新增和移动目标使用 `fs/write-intent`；每个已提交效果之后才发布观测。

全补丁先模拟检查语法、版本、缺失文件与 hunk 匹配；预检拒绝不修改任何文件。提交按操作顺序执行，首个失败后停止且不回滚。返回值逐项区分 `completed`、`failed`、`unknown` 与 `skipped`，保留错误码、补丁/hunk 行号及已知文件变化；`meta.stopped` 与停止摘要不会把部分写入说成整批成功。首项在无副作用时失败，仍返回结构化工具错误。结果未知时必须重新读取受影响文件再决定是否重试。

本地提供方保留主导行尾样式与 UTF-8 BOM；移动先发布目标再删除源文件，源删除失败会明确报告目标已写入、源仍保留。删除或移动的源拼写为符号链接时拒绝，避免把已解析的链接目标当作用户要删除的链接。沙箱逐项在提供方执行器内强制检查，移动的两端在写入前均检查，不依赖工具 schema 隐藏。

### 失败与恢复

用 `path` 代替 `file_path` 调用 `write` 时，工具会在写入前返回 `INVALID_ARGS`。请用 `write({ file_path: path, content })` 重试。

失败被规范化为 `Error: <message>`，并为调用方保留结构化错误码。稳定消息包括 `file_path must be a non-empty string`、`limit must be less than or equal to <max>`、`cannot read "<path>": not found`、`cannot read "<path>": not a regular file`，以及图像路由拒绝 `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`。无论拒绝来自策略还是提供方，`FS_NOT_OBSERVED` 都规范化为 `cannot modify "<path>": file has not been read — read the file, then retry`；`FS_STALE_VERSION` 保留提供方原因并追加 `— re-read the file, then retry`。该次重新读取确认缺失后，`edit` 报告 `FS_NOT_FOUND` 而不会重复陈旧恢复指令，`write` 则使用防护创建。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释工具套件背后的设计决策，并指出实现它们的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

工具就是执行器；策略是事件门禁。工具不注入策略服务，也不检查任何缓存——每次变更都通过 `ctx.waterfall` 向单一意图槽位请求防护，每个操作只在成功后发出 `fs/observed`。`notebook_edit` 在解析 JSON 前检查观察到的版本，然后提交带版本校验的编辑。内部读取不建立会话观察记录。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`Config`、工具组合、`read_image` 附件门禁 |
| [`src/read.ts`](src/read.ts) | `read` 执行器：一次 stat、流式决策、窗口构建、观察 |
| [`src/read-image.ts`](src/read-image.ts) | `read_image` 执行器：路由与媒体类型门禁、有界字节、附件保存 |
| [`src/write.ts`](src/write.ts) | `write` 执行器：意图 waterfall、原子写入、观察 |
| [`src/edit.ts`](src/edit.ts) | `edit` 执行器：意图 waterfall、字面量编辑、观察 |
| [`src/notebook-read.ts`](src/notebook-read.ts)、[`src/notebook-read-output.ts`](src/notebook-read-output.ts) | 有界单元格读取、存储输出校验、版本检查、渲染及完整结果上限 |
| [`src/notebook-edit.ts`](src/notebook-edit.ts)、[`src/notebook.ts`](src/notebook.ts) | 笔记本工具注册、带版本校验的修改及按 JSON 源码位置编辑 |
| [`src/read-render.ts`](src/read-render.ts) | 不依赖 Cordis 的窗口构建与信封格式化 |
| [`src/sandbox.ts`](src/sandbox.ts) | 文件修改的会话策略解析与沙箱拒绝消息 |
| [`src/error.ts`](src/error.ts) | 防护变更失败的稳定模型侧诊断 |
| [`src/mutation-result.ts`](src/mutation-result.ts) | 成功变更的观察记录与规范化结果路径 |

### 各工具流程

各工具使用调用会话的 cwd 解析路径。`read` 与 `read_image` 调用一次 `stat` 获取类型和大小。`write` 与 `edit` 从意图槽位获取防护。`notebook_edit` 在提交时还会校验内部读取的版本，即使未挂载观察策略插件也会进行该校验。

### 观察与并发

`fs/observed` 在操作成功之后通过普通 `ctx.emit` 发出；监听器的约定是同步且只有副作用的记录器，因此异步或可能失败的观察不属于该事件。`read` 与 `notebook_read` 允许并发调度，因为它唯一改变状态的操作是同步记录版本；稍后的修改会在目标锁内重新检查版本，记录器竞态会安全地失败。修改工具保持互斥。`notebook_read` 还会比较获取、解析和结果预算前后的提供方版本；只有版本未变的成功结果才发出观察记录。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从工具逐步进入它们所组合的约定、后端与策略。

- [文件系统子系统](../../../docs/subsystems/filesystem.zh.md)——穷尽式提供方约定、策略事件与错误分类体系。
- [dsh-fs](../fs/README.zh.md)——这些工具消费的 `ctx.fs` 约定。
- [fs-local](../fs-local/README.zh.md)——这些工具运行于其上的宿主文件系统后端。
- [fs-sandbox](../fs-sandbox/README.zh.md)——添加升权字段的沙箱强制后端。
- [fs-observation-policy](../fs-observation-policy/README.zh.md)——通过 `fs/*` 事件防护变更的策略插件。
- [生成工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-fs)——本包注册的穷尽式 schema。

-----

<a id="model-experience"></a>
## 模型体验

### 系统提示词

#### 模型看到的内容

组装时，每个指导段落通过 `ctx.tools.get(name, scope)` 检查对应工具，仅在该 agent 可见时输出。write 段落仅在 edit 可见时推荐 edit。三个工具都可用时，下方原文保持不变；限制的施加、解除和工具注册变化在下次组装时生效。同一检查适用于直接限制 agent 和从历史 descriptor 恢复的 subagent 过滤器，也适用于通过 `run_code` 暴露的 PTC 能力。 write/edit 中的先读后改句子描述观察策略，并非要求调用名为 `read` 的工具。隐藏 `read` 时仍保留这些句子：策略继续保护修改操作，其他产生观察记录的操作（例如 `str_replace_editor` 的 `command: view`）也能建立同一文件观察记录。工具可见性不会禁用该前置条件。

##### Read 指导

```markdown
Use the read tool — not shell commands like cat — to inspect text files. Use offset and limit to continue reading large files.
```

##### Write 指导

```markdown
Read an existing file before overwriting it with write (the default fs-observation-policy requires it) and prefer edit for targeted changes.
```

##### Edit 指导

```markdown
Read a file before editing it (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

#### Token 影响

指导成本取决于可见工具及其适用的跨工具推荐。

#### KV Cache 影响

可见工具集合、插件作用域和指导文本不变时，前缀保持稳定。限制或插件生命周期变化可能从首个变化的段落开始使复用失效。

### 工具 schema

#### 模型看到的内容

模型会看到已生成的 [文件、图像和笔记本工具 schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-fs)，参数使用 snake_case。图片工具只在持久附件存储已挂载时出现；schema 本身与路由无关，严格门禁在执行时拒绝。作用域工具限制可以为某个 agent 移除任一定义。

#### Token 影响

该工具视图中的每个请求都支付固定 schema 成本。

选择补丁编辑时，其指导替换字面量编辑段落，`input` schema 替换字面量编辑 schema。成功渲染 `Success. Updated the following files:` 及 A/M/D 路径；停止提交渲染 `Patch stopped after <completed> of <total> operations.`，随后列出完成、失败、未知与跳过的操作。规范值为原生和 PTC 调用方保留已知文件变化，而模型文本保持紧凑摘要。切换编辑器从首个变化的指导/schema token 开始改变请求前缀；已提交结果追加到保留历史。


#### KV Cache 影响

只要可见工具定义和顺序不变，前缀就保持稳定。注册生命周期或作用域限制可能从首个变化的 schema token 开始使复用失效。

### 读取结果

#### 模型看到的内容

成功读取结果精确为 `<path><resolvedPath></path>`、换行、`<type>file</type>`、换行、`<content>`、形如 `<lineNumber>: <text>` 的编号行、一个空行、一条 footer 和 `</content>`。footer 精确为 `(Output capped. Showing lines <start>-<end>. Use offset=<next> to continue.)`、`(Showing lines <start>-<end> of <total>. Use offset=<next> to continue.)` 或 `(End of file - total <total> lines)`。长行结尾精确为 `... (line truncated to <max> chars)`。读取缺失目标仍返回 `FS_NOT_FOUND`，但会为调用会话记录确认缺失；外部删除的文件被重新读取后，重试的 `write` 可以通过提供方的不替换防护安全地重新创建该文件。

#### Token 影响

读取输出受 `readLimit`、`readMaxLineLength` 与 `readMaxBytes` 限制；保留的调用与结果会反复发送，直到上下文压缩（compaction）。

#### KV Cache 影响

仅追加；新增可见内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 图像读取结果

#### 模型看到的内容

成功的 `read_image` 返回 `<path><resolvedPath></path>`、`<type>image</type>` 和写明媒体类型、规范化尺寸与字节数的 `<content>` 信封，随后是作为原生图像块的图像本身。结果会随持久引用写入会话日志，然后才进入下一次模型请求。

#### Token 影响

图像在之后每次请求中都会计费，直到压缩。每次调用都独立受附件存储的 `maxImageBytes`/`maxImagePixels`/`maxImageDimension` 约束；重复成功调用会在历史中累积，内容寻址只去重存储的字节，不去重每次请求的 token 成本。

#### KV Cache 影响

仅追加；新可见内容跟在可复用请求前缀之后，不会使既有 KV 缓存条目失效。

### 笔记本读取结果

#### 模型看到的内容

`notebook_read` 返回路径、从零开始的单元格窗口、单元格标识、源码、已存储的执行计数及历史输出。它明确声明 `Historical notebook contents; cells were not executed. Stored outputs may be stale.`。截断标记区分缩短的源码/输出文本或省略的输出；`Continue with offset=<next>.` 指明下一个单元格。同一有界窗口作为可回放的结果元数据保留。富媒体只提供描述，不返回图像块或编码数据。

#### Token 影响

`readLimit`、`readMaxLineLength` 和限制完整结果的 `readMaxBytes` 约束每次成功调用。保留的历史会重复发送，直到上下文压缩；`readStreamMinSize` 另行限制获取的笔记本字节数。

#### KV Cache 影响

仅追加；新增可见内容位于可复用请求前缀之后。

### 写入与编辑结果

#### 模型看到的内容

写入精确返回五行包络：`<path><resolvedPath></path>`、`<type>file</type>`、`<content>`、`Created file` 或 `Updated file`，以及 `</content>`。编辑精确返回 `The file <resolvedPath> has been updated successfully.`；对于 `replace_all`，精确返回 `The file <resolvedPath> has been updated. All occurrences were successfully replaced.`。完整写入或替换文本仍保留在 assistant 工具调用参数中。

#### Token 影响

成功文本很少，但大型变更参数和所有结果会反复发送，直到上下文压缩。

#### KV Cache 影响

仅追加；新增可见内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

### 工具错误

#### 模型看到的内容

失败会规范化为 `Error: <message>`。本包稳定的校验和读取消息是 `file_path must be a non-empty string`、`limit must be less than or equal to <max>`、`old_string must be a non-empty string`、`old_string and new_string must differ`、`cannot read "<path>": not found`、`cannot read "<path>": not a regular file`、`offset <offset> is out of range for "<path>" (<total> lines)`、`cannot read "<path>": the <ext> extension does not declare a supported image format; read_image accepts PNG/JPEG/WebP/GIF files, including extension-less files in those formats`、`cannot read "<path>": the file content is not a supported image format; read_image accepts PNG/JPEG/WebP/GIF`、`cannot read "<path>": the bytes do not decode as a supported PNG/JPEG/WebP/GIF image; the file may be truncated or corrupt`、`cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`，以及类型不匹配的修复消息 `cannot read "<path>": the <ext> extension declares <type>, but the bytes use a different image format; rename the file to match its actual format if it is PNG/JPEG/WebP/GIF, or convert it to one of those formats`（无扩展名路径的不匹配报告 `cannot read "<path>": the file signature claims <type>, but the bytes decode as a different image format; the file may be corrupt`）。16-bit 转换失败会报告 `cannot read "<path>": the 16-bit PNG could not be converted to the normalized 8-bit sRGB form; convert it to an 8-bit PNG/JPEG/WebP and retry`。提供方和策略模板在各自包的 README 中逐字列出。模型侧错误包装把所有 `FS_NOT_OBSERVED` 来源规范化为 `cannot modify "<path>": file has not been read — read the file, then retry`；`FS_STALE_VERSION` 保留提供方原因并追加 `— re-read the file, then retry`。两者都保留结构化错误码和原始原因。该次重新读取确认缺失后，`edit` 会报告 `FS_NOT_FOUND`，而不会重复陈旧恢复指令；`write` 则使用带防护的创建。

#### Token 影响

只有失败调用会添加这些保留 token。

#### KV Cache 影响

仅追加；新增可见内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明工具套件何时不合适，或何时需要特别的运维注意。它们是当前包约束，不是通用文件系统对比或任务积压。

- **未交付面向模型的目录列表工具**：`ctx.fs.listDir` 服务于 skill（技能）发现等提供方代码，同级 `dsh-tool-fs-search` 包则提供基于 ripgrep 的 `glob` 与 `grep`，而不是扩展文件系统 seam。
- **`read` 只处理 UTF-8 文本文件**：图像使用独立的 `read_image` 工具；PDF、音频和视频仍延期处理。目录目标为 `FS_NOT_REGULAR_FILE`。
- **媒体类型按扩展名声明**：扩展名选择声明类型，附件存储的魔数校验保持权威；扩展名错误但格式正确的图像会得到改名修复提示，而不是被嗅探接受。只有没有扩展名的路径按文件签名识别格式。
- **对象路径重新走源准入**：对规范化附件对象调用 `read_image` 会把其字节作为新来源重新准入，因此把 `maxImageBytes`/`maxMessageImageBytes` 配置得低于规范化图片字节预算的部署可能拒绝 `ctx.attachments.readImage` 仍可读取的对象路径；默认配置下规范化预算（4 MiB）远低于源上限（20 MiB）。
- **内嵌图像预览依赖 UI 组合**：工具结果卡片经由浏览器的 `tool.call.images` 槽位渲染图像，由附件呈现插件填充；未组合该插件的 UI 改为显示结果的信封文本。
- **没有附件区域工具**：agent 在拥有文件系统路径时可以通过其他可用工具裁剪图片；没有路径的粘贴或拖入图片无法按更高分辨率重新读取。
- **只读取历史笔记本内容**：`notebook_read` 不执行单元格，也不验证输出是否与源码匹配。整个 v4 JSON 文件须在获取上限内；单元格分页不能读取更大的文件。内嵌图片和富格式只返回摘要，不是原生附件。单个单元格被截断的文本没有按字符偏移续读的接口。
- **没有超时接口**：`read`/`write`/`edit` 不接受超时参数，也不声明超时预算；取消只通过 `exec.signal` 传递（见[提供方理由](../README.zh.md)）。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
