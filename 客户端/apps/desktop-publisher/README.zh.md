---
description: "通过可选 dsh 配置档校验并发布保留的白岚桌面版本，无需安装 Electron 构建依赖。"
kind: package-library
---

# Desktop 发布器

[English](README.md) | 中文

## 概述

此私有工作区独立于 Desktop 构建，拥有保留版本校验、显式发布批准、渠道互斥、持久日志和 COS 传输。它保留白岚产物名称、rc7 语义版本、已有 nightly/latest 更新源及安装时的发布者身份。它从不签名、安装更新或更改账户。

## 使用此包

创建可选的 `desktop-publisher` 配置档，将 `@deepseek-ai/dsh-desktop-publisher` 加入 `dsh.profile.bundles`，并将其安装为配置档依赖。只能通过 `dsh --profile desktop-publisher` 启动；此包不声明可执行入口。已有桌面构建和签名脚本仍由 [Desktop](../desktop/README.zh.md)拥有。

在包的 `desktop-publisher` 配置行中设置 `local.configRoot`、`local.releasesRoot`、`local.repository`、`local.runnerName` 和 `local.actor`。两个根目录必须是机器拥有的绝对路径。保留版本的 manifest（元数据清单）必须匹配所选仓库和原始执行器。`local.tagTokenFile` 指向为生产环境显式准备的 GitHub App 安装令牌；检查时不读取它。未配置 local 时，组合的提供方必须注册 `desktopPublisherBackend`；提供方缺失或重复会报错，不会静默选择目标。

请求是包含 `runId` 和 `attempt` 的 JSON 文件，两者均为正十进制数字字符串。以下命令说明操作员的动作；自动验收只使用外部 fake 提供方和临时文件：

```sh
dsh --profile desktop-publisher --check --request /absolute/request.json
dsh --profile desktop-publisher --publish --request /absolute/request.json --approval <checked-digest>
```

检查重新计算每个保留文件的哈希，校验已完成的构建记录和目标，拒绝未签名或未公证的包，并验证平台签名。它返回不含凭据的 SHA-256 批准摘要及原始语义版本。不请求 COS 或 GitHub，也不打开上传凭据。公开部署文件仍为 `configRoot/publishing/test.json` 或 `production.json`；其中引用的凭据文件仅在显式发布时打开。

发布会重新执行本地准备，并在取得既有目标锁前后比较精确的批准摘要。每次远程写入前先记录意图，先核对二进制字节再核对更新清单字节，验证每次结果，绝不盲目重试结果不明的写入。生产环境要求已打包的干净提交和显式标签令牌；绝不移动已有标签。标签失败保留为 `published-tag-pending`，不会报完成。结果不明时，操作员必须先检查保留日志，再重新调用。

## 实现

Cordis 服务、命令消费方和本地后端通过同一个包配置。运行时不导入 Electron 应用或其实现。离线测试可替换外部验证器与传输；保留文件哈希、来源匹配和批准检查仍运行真实代码。[Windows 签名指南](../desktop/windows-signing/README.zh.md)拥有签名凭据和硬件策略；此包只验证已有签名。

## 模型体验

此配置档不启动模型、Session、工具注册表或账户提供方，不影响提示词、token 或 KV Cache。stdout 输出不含凭据的 JSON，stderr 输出分类失败；本地日志保留在可丢弃检出目录之外。

## 已知限制与延后工作

- 此配置档为显式启用，不自动改变已有构建或发布工作流。旧 Desktop 发布脚本在调用方接线迁移前仍可使用。
- 离线 fake 提供方和文件系统测试不能确认真实 COS 权限、硬件信任、公证、安装或生产就绪。Windows 与 macOS 发布操作员必须分别验证这些条件。
- 源码测试覆盖 dsh 配置档；生成产物和筛选安装验收需要仓库构建及依赖窗口。
