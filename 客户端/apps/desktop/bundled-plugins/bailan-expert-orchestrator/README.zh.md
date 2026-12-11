<div align="center">

# 白岚专家提供

**多智能体编排 · PM 先行规划 · 合并花名册专家委派 · 依赖 DAG 任务板 · 门禁交付 · 经验沉淀**

一个 DeepSeek Harness（DSH）**agent preset 插件**：安装后 DSH 即获得一个「白岚专家提供」会话模式——
不亲自写码，而是分诊任务、请项目管理专家规划、把实施委派给最合适的领域专家，并以门禁保证交付质量。

[安装](#-安装) · [工作流](#-工作流) · [五大机制](#-五大机制) · [自定义](#-自定义) · [License](#license)

</div>

---

<a id="everyday-development"></a>

## 用白岚完成日常开发

打开项目文件夹，新建**白岚专家提供**会话，在输入框选择已配置的模型。预设通过白岚自己的 `spawn` 运行本地 `.claude/agents` 定义。专家使用白岚专家档案指定的模型，未指定时沿用当前会话模型。只需配好所选提供商要求的凭据，无需登录 Claude。可选工具 `subagent_claude_code` 会启动 Claude Code，使用它自己的配置与认证。Claude CLI 命令和 Claude 云端托管会话都需要各自的产品入口。

`summon_expert` 与 `summon_experts.experts` 中每一项接受成对可选的 `taskKind`、`taskComplexity`；原有 `task` 仍为自包含任务文本。类别为 `implementation`、`execution`、`planning`、`judgment`、`selection`、`extraction`，难度为 `simple`、`standard`、`complex`。非法或不完整组合在专家启动及任务板写入前拒绝。单次与可续跑调用均将分类以 `request.task` 传给宿主。宿主启用智能路由时，拆分独立任务并按实际工作和难度标注，不额外调用模型分类。受支持的本地 fresh 专家采用宿主模型角色，覆盖专家档案中的模型与推理等级；fork 和外部提供方保留已配置的模型。

### 导入项目专家或技能

在**设置 → 白岚专家提供 · 专家来源 → 导入项目专家或技能**中选择本地项目会话、定义类型和一份不超过 64 KiB 的 UTF-8 Markdown。预览显示来源文件名、版本、目标路径、依赖技能和正文，确认后才创建文件。遇到重名或缺少技能时，处理后重新预览。

YAML 文件头需要小写连字符形式的 `name` 和单行 `description`。可选字段为 `title`、`version` 和技能名称列表 `requiresSkills`。省略版本时，预览显示文件 SHA-256 的前 12 位十六进制字符。导入器拒绝未支持的字段，包括 hooks 和工具权限。现有专家预设从 `.dsh/experts/<name>.md` 发现专家，文件系统技能提供方从 `.dsh/skills/<name>/SKILL.md` 发现技能。

### 添加只读的项目专家

在会话当前工作目录下新建 `.claude/agents/bailan-entry-reader.md`，将下面的 Markdown 连同 YAML 文件头一起保存。

```markdown
---
name: bailan-entry-reader
description: Finds the startup command and entry file for this project.
tools: [Read, Glob, Grep]
---

Find the project's documented startup command and trace it to its entry file. Cite the path and line for each step. If a step is undocumented, say which files you checked.
```

在对话中输入「列出用文件定义的专家，并召唤 `bailan-entry-reader` 找出这个项目的启动命令」。编排者可用 `list_experts({bySource: '.file-layer'})` 查看名单，再把名称作为 `expert` 传给 `summon_expert`。查看答复是否给出了启动命令和对应的源码位置。文件修改会在下次列举或召唤时生效。输入框的专家选择器读取合并花名册，`/expert-<name>` 快捷指令覆盖 11 位内置专家。新建的文件专家可直接在对话中按声明的名称召唤。

对于相同的 `name`，按以下顺序取第一份定义。先查项目的 `.dsh/experts`、用户的 `$DSH_HOME/experts`（默认 `~/.dsh/experts`），再查项目的 `.claude/agents`、用户的 `$CLAUDE_CONFIG_DIR/agents`（默认 `~/.claude/agents`）。给新专家起一个与已有花名册别名、头衔都不同的名称。每个目录只扫描直接放在其中的 `.md` 文件。Claude 格式需要非空的 `name` 和 `description`，Markdown 正文是专家的工作说明。

`tools` 和 `disallowedTools` 接受区分大小写的完整工具名，可以写成 YAML 列表或逗号分隔的字符串。导入的专家只能使用父会话可用且定义允许的工具。白岚的用户和项目专家档案都可以进一步限制工具和 MCP 服务器。任一档案中的拒绝规则优先。即使父会话使用 PTC，导入的专家也固定以 `native` 模式直接调用获准的工具，不能调用 `run_code`。其他白岚专家沿用父会话的工具模式。示例只允许读取和搜索文件。`tools: []` 禁用所有工具。

如果父会话使用 PTC，而旧版 `spawn` 缺少子专家预设支持，白岚会拒绝召唤。请使用支持专家预设的客户端运行该定义。

授予 `Bash` 即授予整个 shell 工具（Windows 上是 `pwsh`）。`Bash(git status)` 这类命令级规则、未知工具名，或 `hooks`、`permissionMode`、`mcpServers` 等不支持的字段都会使该定义停用。字符串 `model` 会给出忽略提示，模型仍由白岚选择。`color` 不影响显示。

### 检查本地网页

在桌面客户端，先打开侧栏浏览器，明确允许将要调用 `browser` 的那个 Session。编排者和每位召唤专家都需要各自授权，子会话不继承父会话同意。`standard`、`ptc`、`cordis` 预设同样如此。未授权时，桌面拒绝浏览器命令，不会另开 Chrome 或 Edge 窗口。停止、关闭标签页或销毁视图会撤销该 Session；只有再次明确允许才能恢复。可以说「打开已启动的本地预览页，点击帮助链接，再给我截图」。

允许调用方桌面 Session 后，若本地预览已经运行在示例地址，可用以下参数打开页面并截图。同样的命令也可在 Web 或 headless profile 的独立浏览器 CLI 中运行。

```json
{"commands":[["open","http://127.0.0.1:5173"],["screenshot","preview.png"]]}
```

已授权的桌面目标保持在侧栏中，`headed` 不切换这个目标。Web 或 headless profile 使用独立浏览器 CLI 时，`headed: false` 选择无头模式，`headed: true` 显示窗口，省略则沿用当前模式；切换 CLI 模式会重启该 Session 的浏览器并关闭它的页面。截图成功后，结果中有图片的绝对路径。

### 导航代码或编辑 Notebook 单元

在 JavaScript 或 TypeScript 项目中，可以问「找到这个函数的定义，再列出谁调用它、它又调用了谁」。桌面的 `lsp` 默认使用随附的语言服务器。`workspaceSymbol` 按名称搜索 `file_path` 所属的项目。`incomingCalls` 和 `outgoingCalls` 需要文件和符号处的光标位置，`line`、`character` 都从 1 开始，列按 UTF-16 代码单元计数。随附的 TypeScript 服务对 `diagnostics` 返回 `LSP_UNSUPPORTED_OPERATION`。要查看编译错误，可运行项目自己的类型检查命令。其他语言需要为对应扩展名配置语言服务器。

已有 Jupyter nbformat 4 的 `.ipynb` 时，可以说「先读 Notebook，在首格前插入一个 Markdown 说明单元」。`notebook_edit` 必须二选一定位，使用已有 `cell_id` 或从 0 开始的 `cell_index`。插入位置在所选单元之前，用单元总数作索引即可追加。替换时提供完整的新内容，替换代码会清空该格的输出和执行计数。删除只移除选中的单元。编辑会保留其他单元，不启动内核，也不执行代码。

## ✨ 它做什么

| 场景 | 行为 |
|------|------|
| 收到任务 | 实施请求或上下文变化时重新分诊（大型 / 小型实施 / 只读）；五锚是里程碑、方案分叉或连续无进展时的协议自检，不是每步运行时强制 |
| 大型任务 | **先召唤 PM 专家**（高级项目经理 / 项目推进专员）产出结构化计划，再逐项委派 |
| 实施改动 | 通常委派专家执行（合并花名册优先；无匹配时回退自带专家库）；协调官按任务需要验收，`readOnly` 是只读声明，不是权限沙盒 |
| 并行协作 | 专家产出走**文件消息总线**落盘，协调官只读摘要不转述全文 |
| 交付前 | **独立评审专家**（评审者 ≠ 实现者，回炉 ≤2 轮）+ **PM 检查点**，双门禁放行 |
| 任务收尾 | 提炼 ≤3 条教训写入**经验池**，下次同类任务自动注入 |

## 🧭 工作流

```
用户请求 → 分诊（每轮重做）
  ├─ 只读操作 → 协调官亲自做
  ├─ 小型实施 → 免 PM，直接委派 1 名执行专家 → 验收
  └─ 大型任务 → PM 规划召唤（高级项目经理）
        → 任务板建档（依赖 DAG）→ 逐子任务委派专家
        → 并行专家产出落盘消息总线 → 协调官只读摘要整合
        → 独立评审（回炉 ≤2）→ PM 检查点 → 交付
        → 经验沉淀（lessons.md）
在里程碑、方案分叉或连续无进展时做五锚协议自检：回顾｜收敛｜反跑题｜协作｜资源
```

## 🧩 五大机制

| 机制 | 说明 |
|------|------|
| 🎯 **每轮分诊 + 五锚自检** | 三级分诊 + 五项显式自检（含"连续 2 轮无进展→换策略或召 PM 重排"），跨轮不漂移 |
| 📋 **任务板 taskboard.py** | 文件任务板：pending→ready→running→done/failed 状态机，`--dep` 依赖 DAG（done 自动解锁下游），崩溃 `recover` |
| 💬 **消息总线 bus.py** | 信箱式落盘消息：`send/read/ack/broadcast/stats`，并行专家零转述协作，省协调官上下文 |
| 🛡️ **交付门禁** | 独立评审（同意/部分同意/反对+理由，回炉上限 2 轮）与 PM 检查点按任务验收；opt-in `commit-msg` hook 仅辅助检查任务号、running 状态和声明范围，不是通用授权平台 |
| 💾 **经验池** | 全局 `lessons.md` + 项目级 `.expert-lessons.md` 双层沉淀，委派任务书自动注入相关教训 |
| 🧙 **原生专家工具** | `list_experts`（浏览合并花名册，紧凑/展开双模式）、`summon_expert`（白纸精召：persona 经 sanitizePersona 注入，解析链 exact→aliases→无歧义 title，shadowed/disabled 拒绝，task 8000 码点上限）、`summon_experts`（批量 ≤8、并发 4、部分成功语义）。递归防护：spawn 子代理带六项 toolFilter deny（不可再召唤专家、不可嵌套 subagent/fork、不可 workflow），工具 schema default 3 纵深兜底——单层委派，无失控专家树 |
| 📚 **每专家经验池 + persona 方法论分层** | summon 自动尾部注入 `expert-lessons/<slug>.md` 该专家历史教训（≤2000 字符，按字符截断，无命中零变化）；支持的 persona 方法文件提供按需深读指针，缺失时回退全量注入；`list_experts` 显式标注跨源 conflict/shadowed，自定义专家删除支持清理 |

## 🆕 v2.8 新特性

| 特性 | 说明 |
|------|------|
| 🛡️ **委派安全门禁** | 记录 origin chain，可报告委派振荡，并可使用工件归属和 opt-in per-cwd 写锁。显式实施绑定（如 `T3`）要求唯一任务板中的条目为 `ready`、owner 为空、依赖均为 `done`，且 CAS 认领成功后才启动专家；检查或认领失败会拒绝召唤。ready 仅表示任务板可派工，不证明批准者身份或宿主授权来源。readOnly、PM-only 和无显式任务 ID 使用独立路径；idle reclaim 只认领 ready/无 owner 任务，不自动召唤专家 |
| 🧩 **per-专家档案与 prompt 瘦身** | 档案每次 summon 现场重读；缺文件保持默认，坏 JSON、缺少 `experts` 根、未知字段或拼错工具字段会在派工前拒绝。合法空配置使用 `{"experts":{}}`。普通专家显式 `tools.allow` 在宿主无法可靠执行时以 `expert_tool_allow_unsupported` 拒绝；Claude 格式专家保留受限 child allowlist。MCP 白名单依赖 `tools.schemas()`，枚举缺失或异常时只警告且不应用；`skills` 是提示约束，`readOnly` 不是权限沙盒 |
| 🧾 **评审台账收口** | v2.7 评审后置 14 项台账全部处置：`taskboard.py --json` 结构化信封、bus 信箱根约定成文、归档同秒碰撞唯一后缀、视图超前/损坏归档板升格 `unrecoverable`，另四项书面裁定留档 |
| 🔌 **兼容性** | 当前客户端根 `package.json` 版本为 `0.2.2-rc.7`，插件包版本为 `2.9.8`；兼容区间以各自 package manifest 为准。历史 alpha 测试记录不作为当前 rc.7 验收证据 |

### #16 工具预算与 #20 idle-edge 自动续领

`DSH_EXPERT_TOOL_BUDGET` 默认关闭，只计入 taskboard 执行面命令（`claim`、`progress`、`heartbeat`、`done`、`fail`、`own`、`vote`）的每任务/专家事件流计数，不限制读取、shell、模型调用或其他编排命令；`done`/`fail` 仍是交付出口。`DSH_EXPERT_IDLE_RECLAIM=1` 是独立 opt-in，只在空闲边沿认领 ready 且无 owner 的任务，不自动召唤专家；续领或重新派工前必须由编排者核对当前 owner 与任务板状态。

续领只认领任务，不把认领伪装成实施；编排者需人工核对已有 owner 后再决定同一任务的后续派工或恢复。

## 🆕 v2.7 新特性

| 特性 | 说明 |
|------|------|
| 🗂️ **崩溃安全的编排状态**（WP-4b） | 任务板改为事件溯源（append-only 事件流为权威、双层完整性哈希、崩溃后确定性重放）；消息总线按派工代际过滤并给出三态裁决，支持增量读取（`--since-seq`）；watchdog 会在孤儿专家的完成证据已在总线上时将其收养。`summon_expert` 可在新代宿主上把中断的专家运行恢复为持久续跑（裁决 Q2=2A——旧代宿主保持一次性行为；`DSH_EXPERT_RESUME=0` 可关闭） |
| 🚦 **质量门禁**（WP-5） | PM 规划阶段先落 `draft`、批准后方生效（`create --draft` / `approve`）；`--kind review` 子任务要求显式裁决——含 findings 校验、自动回炉路由与 `escalated` 终态；多评审任务（`--quorum-m`，默认 3，裁决 Q3=3A）仅在 ≥m 票同向且零反向票时达成裁决，每条回到 `ready` 的路径都重置票数 |
| 📄 **文件层专家与零 token 手势**（WP-6） | 专家 persona 按项目层 > 全局层 > 内置的 `.md` 文件层解析（裁决 Q4=4A）并支持运行时重读；`/expert-<name>` 手势以零模型调用注入 11 位核心专家（见下文「零 token 专家手势」小节） |

## 🆕 v2.6 新特性

| 特性 | 说明 |
|------|------|
| 🔒 **任务板并发** | 写命令支持 `--expected-revision`，旧 revision 具名拒绝且不落盘；POSIX 用 `fcntl`、Windows 用 `msvcrt` 将校验与写入串行化，缺少后端或 Windows 获取锁失败会拒绝命令。`TASKBOARD_DISABLE_FLOCK` 任何非空值显式关闭锁及原子 CAS。撤销代际不能汇报完成，坏板返回 `unrecoverable`，依赖写入前检查环 |
| 📮 **消息总线 at-least-once**（WP-2） | 游标仅在收到成功回执后前进（投递中途崩溃可重投）；携带已撤销 attempt 的消息读取时归档、不进收件箱；收件箱仅剩过期消息时返回显式 skip-round 提示 |
| 🛡️ **门禁执法平面**（WP-3，opt-in） | 零依赖 commit-msg hook（消息格式 + 任务存在性 + 文件范围三查），仅在用户显式开启时安装进你的仓库；验证回执绑定逐文件 SHA-256 范围指纹——回执后任一文件变动即失效 |
| ⚡ **派工即回写** | 显式实施任务要求唯一板、ready、owner 为空、依赖完成且 CAS 认领成功；失败返回拒绝，不启动专家。只读、明确的 PM 规划和无显式任务 ID 召唤保留各自路径 |
| ⚙️ **插件配置** | 部署行提供提示级自动认领和专家回执大小的实时设置，见下方安装说明 |

## 📦 安装

本包由白岚客户端提供，包内技术名为 `bailan-expert-orchestrator`；会话预设选择「白岚专家提供」。会话 preset id 与数据目录保持 `expert-orchestrator`，不提供上游插件安装、支持或更新入口。

升级桌面版后，重启客户端，新建会话并选择「白岚专家提供」。编排者和新召唤的专家可用 `browser` 打开网页、点击、填表和截图。专家档案可通过 `tools.deny` 禁用 `browser`；普通专家显式 `tools.allow` 在无法可靠执行时会拒绝召唤。恢复专家会话时沿用最初召唤时保存的限制；重新召唤即可应用当前档案设置。

独立插件沿用 `python3` 运行任务板与消息总线；桌面通过 `DSH_EXPERT_ORCHESTRATOR_PYTHON` 指定解释器，并将 ASAR 内脚本解析到对应 `.asar.unpacked` 物理路径。桌面打包须解包两个 Python 脚本。内置 `trim-cli` 的 wrapper 与二进制不在本包内。

在「插件 → 白岚专家提供」中打开标有 `dsh-expert-orchestrator` 的部署行，可修改提示级自动认领（`autoClaim`，默认开启）和回执大小（`expertTools.maxResultBytes`，默认 32768 字节，最小 4096）。保存后，运行中的工具即读取新值。关闭后，只读派工和明确交给项目经理的纯规划任务都会跳过提示级认领。带显式 `Tn` 的实施任务始终要先认领成功才能启动。`DSH_EXPERT_AUTOCLAIM=0` 也会关闭提示级认领。普通专家的 provider 在部署行的 `expertTools.provider` 中设置，默认 `spawn`，重载插件后生效。缺少兼容 schema 的安装仍可使用 profile 配置。「设置 → 专家来源」用于管理来源和自定义专家。

### preset 注册机制（v2.5.0+ 起）

自 DSH **0.1.7-alpha** 起，agent preset 是**由 bundle patch 携带的声明行**：一个 `name: '@deepseek-ai/dsh-agent-preset'`、Loader 行 id 为 `preset-<id>` 的插入行，完整 Cordis 组合内联在其 `config.plugins` 里。旧版目录机制（`~/.dsh/.agent-presets/<id>/` 下放 `preset.yml` + `agent.cordis.yml`）**已无任何读取方**——只部署目录的 preset 永远不会出现在会话预设选择器中。本插件因此把组合内联进自身 bundle patch（`cordis.patch.yml` 的 `preset-expert-orchestrator` 行），正常安装插件即可，重启 DSH 后预设即可见可选。`~/.dsh/.agent-presets/expert-orchestrator/` 目录继续作为 preset 的**运行时数据根**（技能、专家、经验池、专家来源）；声明行里的 `skill-filesystem` 用与部署器相同的 `DSH_HOME || ~/.dsh` 公式解析该目录。可续跑专家会话把当时的 persona 和工具限制保存到 `summon-presets/`；临时声明释放或宿主重启后，冷恢复按存档重建组合，且不把它加入预设选择器。存档机制之前建立的会话需要重新召唤。

**当前兼容性**——客户端根 `package.json` 版本为 `0.2.2-rc.7`，本插件包版本为 `2.9.8`；DSH 与 `@deepseek-ai/dsh-tools` 兼容区间以 package manifest 为准。历史 alpha 测试记录不作为当前 rc.7 验收证据。升级桌面版后，重启客户端并新建「白岚专家提供」会话。

### 部署策略（与其他 preset 插件不同）

- **从不删除**目标目录里的任何文件（你加的技能、自定义专家都安全）；
- 部署修订标记变化时刷新协议文件（persona、技能和工具脚本）。同一修订下重启会保留本地手工修改。
- `lessons.md` 与 `expert-sources/`（下载的来源包与合并花名册视图）属于运行时用户数据——**只增不覆盖**。

安装后出厂只含 **11 个 bundled core 专家**（`skills/expert-orchestration/experts/`）。四个上游专家来源包**不随包分发**——在插件设置页的**「专家来源」**面板下载并启用：host 侧经 GitHub 直连或 CDN 镜像双通道拉取，解包前先做 sha256（pinned archive 哈希）验签。安装时安全扫描（凭据泄漏 + 指令注入模式）按来源分两档执行：**注册表来源**（pinned sha256）扫描命中 → 发出警告，由用户确认后放行，不自动拒收；**注册表外自定义/本地路径来源**扫描命中 → 硬拒；符号链接一律跳过并记录，不因此拒包。

专家管理支持专家粒度：已安装来源中的任一专家可单独停用（文件保留，可随时恢复）；并可在设置页创建/编辑/软删除最多 **200 位自定义专家**——custom 来源 rank 仅次于 bundled-core，作为去重代表时优先于来源包重名者；内置与来源包专家为只读引用（修改需复制为自定义副本）；自定义 prompt 为用户自写，不经第三方来源扫描，受长度限额约束。复制来源选择器使用统一主题菜单，列表高度受视口限制并在内部滚动；长专家名和来源 URL 不会撑出设置内容列。

### 创建时专家身份与只读访问

根级 `expert-identity` 行持有 `expertIdentity` 服务和独立的 `bailan_expert_identity` Storage domain（版本 1）。每次新召唤只快照解析器实际选中的定义：`source`、`file`、可空的 `name`/`title`，以及文件层实际提供的 `layer`/`path`。文件专家保留 `.file-layer` 来源、权威文件名和解析后的路径；别名或显示标签不作为身份。激活返回确切 `childId`（或旧式 `id`）后，插件提交实际父 Session 和宿主提供的工具调用、作业编号。同一个批量作业可对应多个子会话。直接结果和后台回执都等待身份写入受理完成；受理后后台工作继续执行。

只读命名空间提供 `read(childSessionId, signal)`，返回记录或 `null`；`watch(parentSessionId, signal)` 先返回完整 `{ entries }` 快照，再返回提交后的完整快照。每次发布都按当前调用者检查父、子 Session 的访问权，并用实际 Session 元数据或父会话的外部子代理目录核对已保存的关联。访问权失效也会从空闲 watch 中移除已撤销的条目。断开连接和卸载服务会释放订阅。此身份不是 Agent Teams 正式成员资格，不增加模型提示或 Session 事件。

### 身份限制与持久化

续跑和历史读取不重新解析创建身份。取消、拒绝和执行失败都保留已提交的绑定；相同重复写入不落盘，冲突身份拒绝覆盖。历史会话、缺少记录和未返回确切子会话编号的 provider 保持未知。激活回执到 sidecar 提交之间若进程崩溃，身份仍为未知，不反推历史。当前 activation 宿主缺失身份服务时拒绝召唤；缺少此能力的旧式 `start` 宿主明确报告身份未知。绑定写入失败会停止并释放已启动子代理，报告写入错误；回收也失败时同时报告回收错误。

该 domain 自行拥有严格记录校验和版本，与核心 Session、子代理 descriptor 格式分离。损坏记录或不支持的版本拒绝打开，不覆盖、删除或迁移原文档。Session 生命周期已被替换时不返回旧记录；不从 preset、标签或后续专家文件内容推断身份。既有 Session 格式代际保持不变。

### 本地源码自部署（可选）

白岚客户端通过 bundle patch 自动挂载部署器，无需手工 composition 条目。

仅当想从本地源码 checkout 加载插件时，才往宿主层 patch（与 dsh-onebot 同款机制）：在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 中插入以下片段：

```yaml
- insert:
    - id: expert-orchestrator-deploy
      name: '/绝对路径/bailan-expert-orchestrator/lib/index.js'
```

部署修订变化时，部署器刷新声明的 PROTOCOL 文件，包括 preset、编排说明、Python 工具、核心专家与包文档；保留经验和运行时专家来源数据，不覆盖宿主层本地挂载。完整刷新清单以 `lib/index.js` 的 `PROTOCOL` 数组为准。

存量迁移提示：若此前在 `agent.cordis.yml` 中手工加过 `expert-orchestrator-deploy` 条目，升级前应先迁移到宿主层 `cordis.patch.yml`，否则部署修订刷新会用出厂版覆盖该条目、静默断掉本地链路。

## 🚀 使用

1. 安装并重启 DSH，会话选择「白岚专家提供」预设（或设为默认）。
2. 直接交代任务即可：编排者自动分诊、请 PM 规划、委派专家。
3. 大型任务可随时插话调整；里程碑与 commit 前会自动过评审 + PM 检查点。

### 输入框「专家」选择器（BaiLan 客户端）

不必在每条消息里写“召唤某某专家”。输入框工具栏里的 **专家** 按钮为**当前会话**指定要用的专家或团队：

- **选专家**：从合并花名册（内置专家 + 已启用来源 + 自定义专家）里勾选，一次最多 8 位（`summon_experts` 的单批上限）。
- **选团队**：把一组专家存成命名团队，之后一键选用。团队每队 1–8 位、最多 50 个，名称不超过 40 字、说明不超过 500 字；团队对所有会话可见，保存在运行时目录的 `expert-sources/teams.json`，部署刷新不会覆盖它。
- **怎么生效**：选择只作用于该会话，并作为运行时上下文告诉编排者“本会话已指定这些专家”。之后直接交代任务即可——多位专家走 `summon_experts`，一位走 `summon_expert`；选的是团队时，编排者可以按任务内容只召唤相关成员，而不是每次全员出动。独立且已就绪的多项任务优先一次批量提交；同一文件、未完成的依赖或无法分隔的共享写入须有序执行。任务板里的写入范围是协作约定，不是文件锁；`readOnly` 只用于声明真实只读任务，不是权限沙盒。改选或清除后，下一条消息起按新的选择执行。
- **边界**：被停用、改名或移除的专家在选择器里显示为不可用，也不会写进给编排者的提示；被召唤的专家自己的会话不继承这份选择；磁盘上只保留最近更新的 200 个会话的选择，更早的会被清理。

省略 `background` 时，原生调用等待结果，PTC `run_code` 调用返回后台任务编号 `jobId`。正常完成时两种模式都以完整 JSON 交付：单专家含 `expert`、`answer` 与 `execution`，批量以 `results` 保留逐项答复/失败；所有结果都带 `delivery` 字节信息。宿主启用 Git 工作树隔离时，可在单专家回执或对应的批量条目中读取 `diagnostic`，获得该专家的检出路径、分支与清理结果。这个字段也计入回执字节预算。两种模式都可指定 `background: true` 让主会话先继续独立工作，或指定 `background: false` 等待完整结果。后台方式需要宿主启用 jobs 与取结果工具；缺少服务会明确报错。主会话在派工回合内可接受插话或停止，收到完成通知后用 `job_output({ job_id: jobId })` 领取结果，使用 `job_kill` 取消任务。取消结算后，仍可用 `job_output` 领取宿主已生成的工作树诊断和批量任务中已完成的条目。如果程序在显示编号前超时，先用 `job_list` 找回已接受的任务，不要重复派工。收到独立的安全检查中断或拒绝时，停止该项委派，不改写重试或转派。

`expertTools.maxResultBytes` 限制插件整次结果 JSON 的 UTF-8 字节数（含元数据）：默认 32 KiB，最小 4096。PTC `run_code` 显示返回的对象时会另加排版。在程序里返回 `JSON.stringify(result)` 可显示紧凑 JSON 原文。`delivery.truncated` 为 true 时，按 `delivery.spill.retrievalHint` 领取保存的完整结果后再验收；可选的逐行回读副本保存失败时保留原始结果引用，原始结果保存失败仍会明确报错。`execution` 报告产生此次结果的子会话请求头及字段来源，冷恢复时取续跑这一轮的值。`null`/`unknown` 表示未观察到，不能据此确认服务端的思考预算。普通专家通过自己的预设明确选择父会话工具模式；导入的 Claude 格式专家保持受限的 native 工具。

**在哪里看被召唤的专家**：专家以普通子智能体的身份运行（会话标题为 `expert:<名称>`），不是客户端「智能体团队」功能里的 teammate，所以不会出现在该面板的“成员”名单里。启用了「智能体团队」的 BaiLan 客户端会在面板的“成员”之外另列一栏“子智能体”，显示本会话召唤过的专家及其运行状态，点击可打开对应会话。本地专家可以读取根会话的团队任务板。需要补充信息时，用团队的 `list_agents` 查到可续写专家的 `target`，再用 `send_message` 发送。

在「智能体团队」面板的项目板列表中选择当前本地会话工作区的板，再查看 `T1` 等板内任务号。刷新会从所选板的事件记录读取最新修订，即使已保存的视图过期也可查看。宿主会检查所有者身份、项目板文件及其事件文件的工作区范围。

### 零 token 专家手势（v2.7）：`/expert-名称`

内置 11 位专家已注册为 **modelInvocable:false 宿主技能**（`skills/expert-gestures/expert-<name>.md`，与 preset 声明一并由 `scripts/gen-preset-declaration.mjs` 从 bundled-core 花名册生成）：在消息里直接输入 `/expert-<名称>`（如 `/expert-backend-engineer`、`/expert-tech-writer`），宿主 pre-step 钩子会**确定性注入**对应手势技能——不消耗模型调用、无模型自主决策环节（此类技能不进模型技能目录，模型经 skill 工具调用会被宿主拒绝，因此不产生任何 token 目录开销）。

手势注入后，persona 仍按文件层前置链现场解析：**项目层 `<cwd>/.dsh/experts/<name>.md` > 全局层 `~/.dsh/experts/<name>.md` > 内置 `skills/expert-orchestration/experts/<name>.md`**（仅按 name 精确匹配）。这些快捷指令读取原生专家文件。`.claude/agents` 定义通过 `summon_expert` 召唤。文件修改在下次使用时生效。三层全部未命中时手势显式报加载失败，不会凭记忆模拟专家。

边界与冲突裁决：手势**仅覆盖稳定花名册**——文件层专家（随建随变）与来源包专家（随来源管理）不注册手势；手势名与既有技能同名冲突由宿主确定性裁决（同层 rank 升序：项目 `.dsh/skills`=100 < 项目 `.agents/skills`=200 < 本 preset 手势=300 < 全局 `~/.dsh/skills`=400 < `~/.agents/skills`=500；跨层就近层整体胜出，败者告警忽略）——用户项目层自建同名技能确定性地优先于手势。已部署 preset 的手势层随下一次 VERSION 标记刷新生效；发布验证以当前客户端 package manifest 与现行文档契约为准。

## 📚 专家来源项目

11 个 bundled core 专家之外的内容来自四个 MIT 许可的上游项目。四者均已登记进 `skills/expert-orchestration/source-registry.json`，并**原样引用、不改名不改内容**（文件按上游原样解包，署名见 [NOTICE](NOTICE)）：

| 项目 | 许可 | 本插件中的采纳关系 | 收录文件 |
|---|---|---|---|
| [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) | MIT | **可选来源**——仅在用户选择后下载 | 171（`categories/**/*.md`） |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | **可选来源**——仅在用户选择后下载 | 202（`plugins/*/agents/*.md`） |
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | MIT | **独立来源包**——作为独立来源整包安装 | 274（`*/*.md`） |
| [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) | MIT | **独立来源包**——作为独立来源整包安装 | 273（`*/*.md`） |

表中数字为各来源 pinned ref 解包实测数（按注册表 include/exclude 规则筛选后实际落盘的文件数，已对照 pinned archive 的 sha256 核验）。

来源不会自动下载，不再使用上游插件 release 整包兜底。仅用户主动选择的来源走 GitHub 直连或 CDN 镜像双通道并做 sha256 验签与分档安装时安全扫描（分档规则见上文部署策略一节）；装好的来源专家在合并花名册中以「来源名 / 原名」组织，跨源重名专家并存并显式标注来源。以上上游项目均为 MIT 许可证，专家正文版权归各自作者所有，本仓库的分发遵循 MIT 并在此声明致谢。

**推荐配置（中文用户）**：来源集建议启用 **awesome-claude-code-subagents + agency-agents-zh**——加上 11 个 bundled core 专家即可覆盖路由表常见条目，且含中文原生专家文本；其余来源按需再加（来源未启用时协议自动降级到 bundled-core，不报错不中断）。**解耦声明**：本插件**不再依赖 dsh-agency-agents**——专家选择以合并花名册（bundled-core + 已启用来源）为主供给；未安装 dsh-agency-agents 时协议完整可用，已安装时其花名册仅视为额外来源、本协议不依赖。

## 🛠️ 自定义

- **专家提示词库**：`skills/expert-orchestration/experts/*.md`，直接增删改，格式照现有文件（头部「适用任务」供分诊匹配）；合并花名册无匹配领域时自动回退到这里。
- **经验池**：全局 `skills/expert-orchestration/lessons.md` + 各工作区 `.expert-lessons.md`。
- **编排协议**：`agent.cordis.yml`（persona 铁律与循环）+ `skills/expert-orchestration/SKILL.md`（完整协议）。

## ✅ 兼容性说明

本 preset 不硬编码任何特定部署的工具名（搜索/浏览器/外部 API），所有机制基于 DSH 标准工具 + 两个零依赖 Python 脚本，可直接跨环境使用。

**当前验收状态**：客户端根版本以 `package.json` 为准（当前 `0.2.2-rc.7`），插件包版本为 `2.9.8`；当前实现与宿主回归已由现行测试覆盖，历史 alpha 记录不作为 rc.7 验收证据。

## 🤝 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — 核心框架
- [MichengAI/dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) — Agency 专家花名册（可选共存来源，本插件不依赖）
- [Asher-2000/dsh-expert-mode](https://github.com/Asher-2000/dsh-expert-mode) — 五锚自检 / 经验池 / 独立评审 / 任务板 / 消息总线五个机制的灵感来源
- [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) · [wshobson/agents](https://github.com/wshobson/agents) · [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) · [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) — 专家库引用来源（MIT）

## License

[MIT](LICENSE) © mario841859784
