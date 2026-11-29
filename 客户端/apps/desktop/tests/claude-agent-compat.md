# 验证本地 Markdown 专家

在客户端仓库根目录运行下面的 PowerShell 命令。桌面用例使用已构建的工作区包，因此需要先完成仓库的 `pnpm run build:artifacts`。测试在独立的临时目录创建专家、笔记本和 headless profile，使用本地脚本模型驱动白岚的 `spawn`。

```powershell
$env:DSH_EXAMPLE_MODE = 'lib'
node node_modules/vitest/vitest.mjs run apps/desktop/tests/claude-agent-profile.spec.ts
node node_modules/vitest/vitest.mjs run apps/desktop/tests/claude-agent.spec.ts
node --test apps/desktop/bundled-plugins/bailan-expert-orchestrator/test/claude-preset.test.mjs
```

| 场景 | 测试核对的结果 |
| --- | --- |
| 列出项目专家、召唤、释放、按原会话恢复 | 父子使用相同的白岚模型。两轮子会话均只提供 `read`，能读到随机标记，直接调用 `write` 与 `notebook_edit` 均失败。临时目录中没有创建目标文件。 |
| 四位专家分别处理自己的笔记本 | `Read` 仅允许读取。`Read, NotebookEdit` 允许读取并替换 Markdown 单元格。`disallowedTools` 中任一 `Edit` 或 `Write` 都会阻止替换。测试读取四份磁盘文件核对最终内容。 |
| PTC 父会话召唤只读专家 | 父会话通过 `run_code` 调用 `summon_expert` 并领取结果。子代理只提供原生 `read`，能读到随机标记，直接请求 `run_code` 被拒绝。 |
| 修改 YAML 和白岚权限档案 | 文件扫描、同名优先级、字段诊断、平台映射与档案交集通过同一个 `list_experts` / `summon_expert` 入口检查。同一正文使用不同权限时分别保存。改写已保存的工具清单后，恢复会拒绝该记录。 |

要使用已解包的桌面版本，在执行第一条测试命令前设置 `DSH_EXPERT_CLAUDE_DSH_ROOT` 为该版本的 `resources/dsh` 绝对路径。设置 `DSH_EXPERT_CLAUDE_ELECTRON` 为对应的客户端可执行文件可使用内嵌 Node。测试会从该版本的 `node_modules` 加载插件及其依赖。所有写入仍在临时工作区和临时用户目录中。
