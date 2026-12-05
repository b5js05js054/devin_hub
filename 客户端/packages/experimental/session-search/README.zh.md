---
description: "为智能体提供搜索和读取当前工作区历史会话的工具。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-session-search

[English](README.md) | 中文

## 概述

为所有智能体提供五个实验性只读全局工具，用于搜索历史会话。内容索引在首次搜索时打开，由所有智能体共享。Web 和 Desktop 随附此配置包，默认关闭。在插件页选择它即可启用。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在 Web 或 Desktop 中打开插件页，在官方分组启用 **会话搜索**。关闭后移除其配置层。

启用或关闭组合包会在运行中的 Host 注册或移除其全局工具，因此所有预设（包括 minimal）中的每个智能体都会在下一次请求时看到变化。

打开会话，选择**搜索会话**并输入词语或短语。可按消息角色和 UTC 日期筛选，打开命中项即可读取对应位置的当前正文。索引数据丢失后，选择**重建消息索引**。关闭索引时仍可使用**会话用量**。

安装此包的 base 配置档可通过 [CLI 配置补丁](cli.patch.yml)运行命令。将示例补丁路径改为安装位置，使用自己的会话 ID 和搜索结果中的消息序号。使用 `--json` 获取结构化输出，或用 `--lang zh` 查看中文。

```sh
dsh --profile insights --patch ./cli.patch.yml usage session-17 --group model
dsh --profile insights --patch ./cli.patch.yml search session-17 "meeting notes" --role user
dsh --profile insights --patch ./cli.patch.yml read session-17 session-42 9
dsh --profile insights --patch ./cli.patch.yml rebuild session-17
```

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

[`cordis.patch.yml`](cordis.patch.yml) 插入 Host 组 `optional-session-search`，在全局工具层注册这些工具。后续配置补丁可以按 id 覆盖其条目。[配置组合器](../../boot/app-boot/README.zh.md) 负责补丁顺序和错误处理。

智能体工具使用按需打开的内存语义索引。侧边栏与 CLI 共用当前配置档的 `profiles/<profile>/message-search.sqlite` 数据库，首次使用时打开。它只保留本会话当前可见的用户输入和助手文本。基础配置档不会打开搜索数据库。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

[能力实现](../tool-session-query/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

间接影响，通过[能力实现](../tool-session-query/README.zh.md) 贡献模型上下文和结果。

#### KV Cache 影响

此配置层不直接添加请求内容；能力实现负责工具目录、提示和结果的缓存影响。切换组合包会改变运行中会话的工具列表，使其已缓存的请求前缀失效一次。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 关闭组合包会关闭数据库。最近的派生索引保留在磁盘上，供下次启用时使用。删除配置档或清理本地会话数据时应一并考虑该文件。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者上下文 — 点击展开</summary>

无。

</details>
