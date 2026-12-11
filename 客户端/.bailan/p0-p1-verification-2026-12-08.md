# 客户端 P0/P1 实施与验收记录

本记录区分已通过的请求范围验收、未通过的仓库级检查和未执行的验证。现存安装器、账户、主进程、模型路由与锁文件改动均保留；未提交、推送、部署或发布。

## 已实现

- 当前 Session 能力从 live Agent 和同一执行视图查询，不以包已安装推断可调用；未加载 Session、PTC 依赖缺失与发现权限被拒绝均显式显示。见 [Host 查询](../packages/boot/plugin-manager/src/index.ts#L301-L315) 与 [Client](../packages/client/ui-plugin-manager/src/client/SessionCapabilities.tsx)。
- Agent 控制用户实际所见的 Electron 侧栏页面。主进程拥有 Session/租约授权与停止权，停止会取消并等待在途工作，旧结果失效；取消单个请求不等于撤销授权。Desktop 普通和专家 preset 在缺少同页消费者时拒绝，不新开 CLI 浏览器。Web/headless 保留 CLI 默认。见 [主进程](../apps/desktop/src/browser-guests.ts)、[工具路由](../packages/browser-use/tool-browser/src/index.ts#L269-L290) 与 [升级说明](../docs/upgrade-guide/v0.2.2-rc.7/desktop-same-page-browser/guide.zh.md)。
- 任务状态区分运行、等待用户、完成、失败、取消/中断；不从 inactive 推断任务成功。专家身份按实际解析定义和确切 child/job ID 持久化，缺失保持未知，不从标签推断身份或正式 Team 成员关系。见 [独立身份服务](../apps/desktop/bundled-plugins/bailan-expert-orchestrator/lib/agent-identity.js)、[Factory 类型](../packages/client/ui-subagent/src/types.ts) 与 [语义](../docs/subsystems/subagent.md#delegation-annotations)。
- 计划、diff 与截图反馈经原 Session prompt queue 回到执行；失败保留草稿，截图反馈保留用户看到的原始字节，计划批准单独处理。见 [反馈投递](../packages/client/ui-deliverables/src/client/review-feedback.ts#L23-L50)。

## 最新通过的证据

所有下述命令均在工作区通过 direct Node 执行，未运行全量测试套件。

| 验证 | 结果 | 范围/方法 |
|---|---|---|
| build:artifacts | 7/7 | `node --import tsx/esm scripts/build.ts --scope artifacts`；519 Client artifacts |
| 随后的 build:check | 2/2 | 同一脚本 `--scope check`；最新测试修改后再次通过 |
| 真实 Electron 侧栏 | 1/1 | [agent-sidebar.e2e.ts](../apps/web/tests/browser-debug/agent-sidebar.e2e.ts)；真实 preload/webview/CDP，Allow 前拒绝、同页输入点击截图、Stop、显式恢复、用户原生输入撤销 |
| 真实专家 Web 链路 | 1/1 | [expert-identity.e2e.ts](../apps/web/tests/expert-identity.e2e.ts)；实际 bundled plugin/Loader/HTTP/summon/job/local child，只脚本化模型响应，验证刷新历史和普通伪标签保持未知 |
| 真实反馈/能力/jobs Web | 3 文件/4 测试 | [feedback](../apps/web/tests/review-feedback.e2e.ts)、[capabilities](../apps/web/tests/session-capabilities.e2e.ts)、[jobs](../apps/web/tests/live-job-stream.e2e.ts) |
| 工具和 preset 路由 | 3 文件/58 测试 | [tool-browser](../packages/browser-use/tool-browser/tests/tool.spec.ts)、[preset defaults](../packages/bundle/web-app/tests/browser-defaults.spec.ts)、[Desktop](../apps/desktop/tests/expert-browser.spec.ts) |
| 专家原生 Node 回归 | 5 文件/96 测试 | identity Host+Client、旧 interruption/policy、动态 browser preset；实际 Storage/Loader/gateway/local spawn，含绑定失败清理与撤权 |
| 身份 UI | 9 文件/185 测试 | ui-subagent、ui-jobs、可选 Team；真实 Loader/renderer/resource，外部 Remote 输入脚本化；执行需现有 `NODE_PATH=node_modules/.pnpm/node_modules` |
| Desktop 专家生命周期 | 2 文件/18 测试 | actual identity dependencies + cold resume、后台任务取消、模型结果收集 |
| 能力/浏览器聚焦 | 5 文件/31 测试 | availability、capabilities、Desktop controller/React/controller lifecycle |
| Client 同页接线 | 3 文件/12 测试 | sidebar assembly、request、Electron agent adapter |
| 新增验收及工具范围 lint | 0 errors/warnings | type-aware oxlint；最新 5 个指定 TS 文件 |
| 文档 | 2068 文件链接通过 | 命名 README/subsystem 配对通过；升级指南结构通过；config catalog 生成后 freshness 通过 |
| 工作树空白 | 通过 | `git diff --check` |

最终专家 UI [可读输出 golden](../apps/web/tests/expected/expert-identity/annotations.expected.md)同时确认 catalog、job、未知普通子会话与 retained header 的内容。真实 Web 和 Electron 分别验证；不将 jsdom/CDP 模拟测试称为完整桌面端验收。

## 第二轮目标收口复核

本轮不修改产品代码或已有 fixture，只核对当前工作树、已构建产物与整项目标覆盖，并追加实际执行证据。当前没有在运行的专家、后台作业或终端；原有未提交改动和锁文件 +78 行仍保留。

| 复核项 | 本轮结果 | 证据 |
|---|---|---|
| 当前产物 | 519 个产物摘要一致 | `readClientBuildRecord(process.cwd())` 校验通过；未仅凭时间戳判断 |
| 当前编译 | Host/Client 2/2 | 已有最新 build:artifacts 之后再次执行 `build.ts --scope check` |
| 主要真实 Web/Electron 链路 | 5 文件/6 测试通过 | [结构化结果](p0-p1-objective-round2-web.json)：Session 能力、三类反馈回到原任务并执行、专家身份和刷新历史、后台输出、真实 Electron Allow/Stop |
| 工作流与后台任务 | 2 文件/6 测试通过 | [结构化结果](p0-p1-objective-round2-workflow.json)：完成子会话仍可打开、刷新重建历史、后台任务主动停止 |
| 状态和执行准入 | 12 文件/189 测试通过 | [结构化结果](p0-p1-objective-round2-scoped.json)：等待用户与五种结算状态、同页停止与取消、Session 能力和 Desktop preset 拒绝策略 |
| 工作区保护 | 通过 | `git diff --check`；先前安装器、模型路由、descriptor WIP 与锁文件改动仍在 |

[旧计划审阅 replay 本轮结果](p0-p1-objective-round2-plan-review.json)仍为 6/7，失败于[批准后界面 golden 比较](../apps/web/tests/plan-review.e2e.ts#L133-L158)。该断言之前，实际工具结果 `Plan approved`、后续模型输出 `DONE`、审阅卡移除和刷新后计划恢复的断言均已通过；不能把该 golden 失败报告成批准或反馈执行失败，也不能因此宣称整个 replay 通过。本轮没有改写 golden、Session fixture 或 normalizer。

目标中的当前 Session/preset 权威能力、用户控制下的同页浏览器、任务/委派身份状态、三类反馈回到原任务，以及范围内构建和真实 Web/Electron 验收均有对应证据。下列残余检查继续明确保留，不扩展为清理全仓库或发布任务。

## 仍未通过或未执行

- 当前 [expert-browser.spec.ts](../apps/desktop/tests/expert-browser.spec.ts) 全文件 type-aware lint 仍有 13 项 unsafe-any 诊断，来自已有动态 JS import 与 Vitest asymmetric matcher 写法；相关模式已对照 HEAD，未顺带改写旧测试。行为测试和 Host/Client aggregate 编译通过。
- 此前 plan-review recorded replay 为 6/7；剩余 Generation settings golden 差异及 Windows ACL skill/catalog/time 注入差异未通过，未改写 Session fixture 或 normalizer 掩盖。
- 此前全量 GUI 基线 11,179 项：11,085 通过、92 失败、2 pending；未逐项归因，不能全部称作既有问题。本轮未重新跑全量。曾有范围聚合 833/834，剩余 Windows symlink EPERM；license 场景曾报 Windows npm_execpath 缺失，未确立产品断言失败。
- 此前仓库级 Cordis catalog 检查仍有 32 项 type-link coverage 违例；export JSDoc 162 项；type-equiv、tsconfig alias、Client i18n/theme 等也有其他范围问题。未顺带修改无关源码或手写 generated region。config catalog 本轮已单独生成并验证通过。
- 曾有并发聚焦集 106/108、两项 browser-tool 20 秒超时；后续完整 browser-tool/preset 聚焦 58/58 通过，不能据此声称所有并发压力下的时限已验证。
- 未执行新安装器/签名发布包验收、真实模型 API 验收或真实登录网站流程。专家身份 external-provider catalog association 路径没有独立通过测试；已验证本地 spawn 和持久历史。
- 锁文件仍为先前的 +78 行；未回滚、丢弃或擅自清理。

## 最终状态

请求范围内实现、构建与真实 Web/Electron 主要验收已完成；这不表示仓库全量门禁全绿。所有仍相关的后台作业结果均已领取，无遗留 terminal。
