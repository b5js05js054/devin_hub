---
description: "从本地终端操作一个已配置的 POSIX SSH 开发工作区。"
kind: "package"
---

# @deepseek-ai/dsh-ssh-workspace

[English](README.md) | 中文

专用 dsh profile 在本地终端显示工作区列表。每项配置指定已授权的 OpenSSH 别名、远端目录、已固定摘要的辅助程序和语言服务器。输入 `connect ID` 选择工作区。提示符显示别名、远端确认的目录和连接代。[配置与示例](../../../examples/ssh-workspace/README.zh.md)

<a id="operations"></a>
## 操作

| 命令 | 作用 |
|---|---|
| `list`、`connect ID`、`disconnect` | 列出配置、建立一条连接或撤销当前连接代。 |
| `ls [DIR]`、`read FILE`、`save` | 列出目录或读取大小受限的 UTF-8 文件。保存时输入一个 JSON 字符串，仅替换已读取的同一文件版本。 |
| `terminal` | 将本地 TTY 接到远端工作目录内的 PTY。Ctrl+] 关闭这个终端。 |
| `symbols FILE` | 使用在当前工作目录运行的 stdio 语言服务器读取文档符号。 |
| `preview FILE.html` | 取得私有回环地址并打开静态 HTML 单页预览。刷新时重新读取远端文件。 |
| `preview` | 读取配置的远端 IPv4 回环 HTTP 服务首页。用户负责启动开发服务，SSH 子进程提供方在确认的工作目录内运行 curl。 |

将[示例 profile](../../../examples/ssh-workspace/cordis.patch.yml)单独安装。工作区列表在用户选择前保持离线。文件、终端、语言服务与预览共用一组私有提供方。辅助程序断线时，这组提供方和预览链接随即失效。重新连接后需重新打开文件。若保存期间发生断线，请先检查远端内容再决定是否重试。

<a id="model-experience"></a>
## 模型体验

此人工 profile 的工作区命令和输出保留在本地终端，不进入模型上下文。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

该 profile 不产生模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- SSH 提供方要求两端均为 Linux 或 macOS，支持 OpenSSH 连接复用，已安装辅助程序并固定其摘要，已验证主机密钥，且具备非交互认证条件。远端账户决定人工终端和语言服务器的权限。Windows 可列出离线目标并运行可移植的 fixture 验证。[SSH 部署前提](../ssh/README.zh.md#deployment-prerequisites)

- 预览呈现页面文字、HTML 结构及内联样式，省略脚本、导航、子资源、HMR 和 WebSocket。可选 HTTP 预览使用已安装的 curl，仅向远端回环地址所声明端口的根路径发送 GET，限制时长和字节数，并拒绝重定向。链接在更换预览或断开时失效，浏览器可以继续显示先前已经收到的内容。
