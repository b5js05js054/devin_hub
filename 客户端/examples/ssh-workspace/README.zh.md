# 使用已配置的 SSH 开发工作区

[English](README.md) | 中文

准备独立的 dsh profile、已获授权的 OpenSSH 别名，以及已安装并固定摘要的辅助程序。两端均须满足 [SSH 提供方的条件](../../packages/ssh/ssh/README.zh.md#deployment-prerequisites)。

1. 在 `$DSH_HOME/profiles` 下新建 `ssh-workspace` 目录，复制[清单](package.json)和[配置示例](cordis.patch.yml)。空 bundle 列表使该 profile 只加载人工控制台。将发行版中版本匹配的工作区插件安装到这个 profile。若使用已构建的源码，可将 profile 的 `node_modules/@deepseek-ai/dsh-ssh-workspace` 链接到[工作区包](../../packages/ssh/ssh-workspace/README.zh.md)所在目录。
2. 编辑 profile 的配置，将示例别名、目录、辅助程序路径、摘要和语言命令替换为部署值。凭据保留在原来的 OpenSSH 配置中。为各行设置独立的工作区 ID。要预览已经运行的 HTTP 服务，可启用 `preview.port` 并填入该工作区在远端预留的端口。
3. 运行 `dsh --profile ssh-workspace --list` 核对配置。在交互式终端运行 `dsh --profile ssh-workspace`，输入 `connect notes` 选择示例工作区。提示符包含别名、经远端确认的目录和连接代。
4. 用 `ls`、`read index.ts` 和 `symbols index.ts` 查看工作区中的源文件。需要替换内容时输入 `save`，再输入 JSON 字符串，例如 `"hello\n"`。`terminal` 打开人工 PTY，Ctrl+] 返回。`preview index.html` 预览静态文件，`preview` 预览已配置的开发服务。在运行 Harness 的机器上用浏览器打开输出的回环地址。
5. 输入 `disconnect` 断开或 `quit` 退出。用同一 ID 重连会得到新连接代，文件、终端和预览须重新打开。[操作与限制](../../packages/ssh/ssh-workspace/README.zh.md)

<a id="verify-with-local-fixtures"></a>
## 使用本机 fixture 验证

在客户端仓库安装依赖并运行以下命令。发行入口验证还需要当前的 Host 构建产物。两项验证使用临时目录和回环页面。

```sh
node node_modules/vitest/vitest.mjs run --config packages/ssh/ssh-workspace/vitest.fixture.config.mts
node --test packages/ssh/ssh-workspace/tests/profile.built.e2e.mjs
```
