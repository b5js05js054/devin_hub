# 内置提示词

[English](README.md) | 中文

本随包插件为 DeepSeek Harness 客户端请求提供可选的模型专用提示词段落。宿主插件名为 `bailan-builtin-prompts`，根 Loader 行为 `builtin-prompts`；两个开关关闭时插件仍保持挂载。设置 → 通用设置页面末尾提供独立的无限二代与 GPT Instruct 开关。两项默认均为 false；修改后影响下一次组装，已经开始的组装沿用开始时的开关快照。

| 开关 | 精确模型 ID | 客户端预设 |
| --- | --- | --- |
| Infinite Gen2 | `deepseek-flash`、`deepseek-v4-pro`、`deepseek-v4.1-flash-free` | 长任务进度与结果核对 |
| GPT Instruct | `gpt-5.6-sol`、`gpt-5-6-sol` | 变更前后对照、重开交付物 |
| GPT Instruct | `gpt-6-astra` | 从最近完成的步骤继续工作 |
| GPT Instruct | `gpt-6.1-sol` | 基线、变更范围与恢复核验 |

匹配使用本次请求已解析的 `variables.model`，要求精确相等。已有会话在下一次请求时使用当前选择的模型。

## 在会话中使用无限二代

打开「设置 → 通用设置 → 无限二代」，并在会话中选择表内的 DeepSeek 模型，输入框上方会显示预设状态。切换到其他型号或关闭开关后，状态条随之收起。状态条读取宿主已保存的设置和当前会话选择的模型。会话运行期间，状态条也显示当前会话正在运行。

只读工具 `infinite_gen2_profile` 返回客户端预设名称、已安装插件版本、适用型号和预设用途。开关打开后，原生工具列表仅在匹配的请求中列出它。通过 `run_code` 调用工具时，其他型号也可能看到工具名，宿主会按发起调用的会话型号决定是否返回档案。关闭开关会撤销工具注册。

## 请求调用链

ConfigForms 将两个开关保存到档案。`system-prompt/assemble` 监听器等待下游返回后，向本次请求追加匹配的预设，并设置 `interpolate: false`。权威完整段落优先。AgentLoop 会在请求头中记录最终系统提示词，供会话回放使用。

两个开关作用于当前客户端的 Harness 档案。外部 Codex 进程使用自己的配置。卸载插件会撤销请求监听器、工具、设置行和输入框状态条。预设文件缺失时，插件会在激活阶段报错。

## 资产与验证

源码和已安装插件各自的清单定位同一组客户端工作预设。构建脚本将四份预设复制到历史文件名下，并在发行清单中记录包内路径。[NOTICE](NOTICE) 列出了上游参考版本。随包许可分别见 [Infinite Gen 2](prompts/infinite-gen-2/LICENSE)、[GPT Instruct](prompts/gpt-instruct/LICENSE) 和[客户端集成](LICENSE)。

在客户端工作区运行 `pnpm exec vitest run apps/desktop/tests/builtin-prompts.host.spec.ts`，可验证真实 Cordis Loader 组合、默认值、精确匹配、热更新、作用域模型选择、字面花括号、卸载及请求日志回放。测试使用离线记录适配器，不验证真实供应商行为。桌面测试分别负责打包、设置界面和浏览器检查。
