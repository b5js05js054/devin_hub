---
description: "在本机 Web 设置中审阅和检索项目笔记。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-project-memory

[English](README.md) | 中文

## 摘要

本机所有者可以提交附有来源的项目笔记，逐版批准。此可选插件包在配置中启用后，会在设置中加入「项目记忆」。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

打开**设置 → 项目记忆**，选择已登记的项目。填写笔记和来源，点击**提议保存记忆**，核对显示的版本。点击**批准此版本**后，这一版才能被检索。**纠正**会打开新的提案，可同时修改笔记和来源。在纠正获得批准之前，检索仍返回上一次批准的版本。展开**版本历史**可以查看早先的笔记及来源。点击**删除**并确认，会从本地记忆存储中移除所有版本。停用插件会关闭界面，保留已存储的笔记。

<a id="understand-the-implementation"></a>
## 了解实现

[插件包补丁](cordis.patch.yml)挂载一个实验包。六个生成的 Remote 方法要求调用方拥有所有者身份，且工作区 ID 已登记。每次编辑都会检查所属项目和审阅人看到的版本。存储域将笔记写入已配置的本地后端。写入前会检查笔记和来源两个字段。常见凭据标签、凭据字符串、私钥标记、电子邮箱和 URL 用户信息会触发拒绝，提示中标出具体字段。提交前也请自行核对其他个人信息。

检索统一大小写和 Unicode 兼容形式。最近获批的正文或来源必须包含全部查询词。[固定语料](tests/retrieval.host.spec.ts)含四条中英文笔记和五个查询，共标注四个相关结果。整串子串检索召回两条，当前实现召回全部四条。两者均无误报。同一测试还覆盖待批准、其他项目和已删除的笔记。以上数字仅适用于这组语料。

<a id="further-exploration"></a>
## 延伸阅读

- [存储域](../../storage/storage-domain/README.zh.md)
- [工作区注册表](../../workspace/workspace/README.zh.md)

<a id="model-experience"></a>
## 模型体验

无，用户在本机设置中审阅和保存笔记，笔记不会进入模型请求。

#### KV Cache 影响

无。审阅和检索访问本地存储，模型输入保持原样。

## 已知限制与待办工作

<a id="known-limitations-and-deferred-work"></a>

- 检索按实际出现的文字匹配。同义词和未分词的复合查询可能漏掉相关笔记。
- 敏感字段检查识别已知格式，无法判断所有私人事实。请使用与 Host 配置相同的访问控制来保护本地存储目录及备份。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者说明</summary>

[Web 验收场景](../../../apps/web/tests/project-memory/review.e2e.ts)在临时配置中安装可选插件包，通过 Chromium 操作中英文设置界面。

</details>
