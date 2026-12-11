<div align="center">

# 白岚专家提供

**Multi-agent orchestration · PM-first planning · merged-roster expert delegation · dependency-DAG taskboard · gated delivery · experience pooling**

A DeepSeek Harness (DSH) **agent preset plugin**: once installed, DSH gets a "白岚专家提供" session mode that never implements changes itself — it triages every request, has a project-management expert plan the work, delegates implementation to the best-fit domain experts, and gates delivery with independent review.

[中文文档](README.zh.md)

</div>

---

<a id="everyday-development"></a>

## Everyday development with BaiLan

Open your project folder, start a **白岚专家提供** session and select your configured model in the composer. The preset runs local `.claude/agents` definitions through BaiLan’s `spawn` provider. An expert uses the model from its BaiLan expert profile or the current session model. Use the credentials your chosen provider requires. No Claude login is needed. The optional `subagent_claude_code` tool launches Claude Code with its own configuration and authentication. Claude CLI commands and hosted Claude sessions are outside the local file format’s scope.

`summon_expert` and each `summon_experts.experts` item accept optional `taskKind` and `taskComplexity` together; the existing `task` remains the self-contained task text. Kinds are `implementation`, `execution`, `planning`, `judgment`, `selection`, and `extraction`; complexity is `simple`, `standard`, or `complex`. Invalid or incomplete pairs reject before expert startup and taskboard writes. These fields reach the Host as `request.task` on both one-shot and continuable calls. When Host smart routing is enabled, split independent work and classify its actual work and difficulty without a separate model call. Supported local fresh experts use Host model roles, overriding expert-profile model and effort selections; fork and external providers retain their configured models.

### Import a project expert or skill

In **Settings → 白岚专家提供 · 专家来源 → Import a project expert or skill**, choose a local project session, select the definition type and open a UTF-8 Markdown file up to 64 KiB. Review the source filename, version, destination, required skills and body before confirming. Resolve any duplicate name or missing skill and preview again.

The YAML header requires a lowercase kebab-case `name` and a single-line `description`. Optional fields are `title`, `version` and a `requiresSkills` list. Without a declared version the preview shows the first 12 hexadecimal digits of the file’s SHA-256. The importer rejects unsupported fields, including hooks and tool permissions. The existing expert preset discovers `.dsh/experts/<name>.md`. The filesystem skill provider discovers `.dsh/skills/<name>/SKILL.md`.

### Add a read-only project expert

Create `.claude/agents/bailan-entry-reader.md` in the session’s current working directory. Copy the Markdown below, including its YAML header.

```markdown
---
name: bailan-entry-reader
description: Finds the startup command and entry file for this project.
tools: [Read, Glob, Grep]
---

Find the project's documented startup command and trace it to its entry file. Cite the path and line for each step. If a step is undocumented, say which files you checked.
```

Ask “List file-defined experts and summon `bailan-entry-reader` to find this project’s startup command.” The orchestrator can list the name with `list_experts({bySource: '.file-layer'})` and pass it as `expert` to `summon_expert`. Check for the cited command and source location in the answer. File edits take effect on the next list or summon. The composer picker reads the merged roster, and `/expert-<name>` shortcuts cover the 11 bundled experts. Use the declared name in chat for a new file-defined expert.

For the same `name`, BaiLan first checks project `.dsh/experts`, then user `$DSH_HOME/experts` (default `~/.dsh/experts`), project `.claude/agents`, and finally user `$CLAUDE_CONFIG_DIR/agents` (default `~/.claude/agents`). The first matching definition wins. Use a distinctive name to avoid existing roster aliases or titles. Each directory is scanned for top-level `.md` files. A Claude-format definition needs a nonempty `name` and `description`. Its Markdown body supplies the instructions.

`tools` and `disallowedTools` accept whole, case-sensitive tool names in a YAML list or a comma-separated string. An imported Claude-format expert can use only tools available to the parent and permitted by its definition; its restricted child tool list remains enforced. BaiLan expert profiles can apply supported deny rules and MCP server restrictions. An explicit `tools.allow` in an ordinary profile is rejected as `expert_tool_allow_unsupported` when the host cannot enforce that allowlist; the expert is not spawned. An MCP allowlist depends on `tools.schemas()` being available; a missing or failing enumeration emits a warning and leaves MCP visibility unchanged. `skills` is a prompt-level constraint, and `readOnly` is a coordination declaration rather than a permission sandbox. The example can only read and search files. `tools: []` permits no tools.

If a PTC parent uses an older `spawn` provider that lacks support for child presets, BaiLan rejects the summon. Use a client with expert preset support to run the imported definition.

A `Bash` grant allows the shell tool (`pwsh` on Windows). A command rule such as `Bash(git status)`, an unknown tool, or an unsupported field such as `hooks`, `permissionMode` or `mcpServers` disables that definition. A string `model` produces a notice and leaves model selection to BaiLan. `color` has no effect.

### Check a local webpage

On Desktop, open the Sidebar browser and explicitly Allow the exact Session that will call `browser`. The orchestrator and each summoned expert need their own grant; a child never inherits its parent’s consent. The `standard`, `ptc` and `cordis` presets use the same rule. Without a grant, Desktop refuses browser commands instead of opening a separate Chrome or Edge window. Stop, closing the tab or destroying the view revokes that Session until you explicitly Allow it again. For example, ask “Open my running preview, click its Help link, and return a screenshot.”

After allowing the calling Desktop Session, these `browser` arguments capture a local preview already running at the example address. The same commands work with the separate browser CLI in Web or headless profiles.

```json
{"commands":[["open","http://127.0.0.1:5173"],["screenshot","preview.png"]]}
```

The authorized Desktop target stays in the Sidebar; `headed` does not change that target. In Web or headless profiles using the browser CLI, `headed: false` selects headless operation, `headed: true` shows its window, and omitting the field keeps the current mode. Changing CLI mode restarts that Session’s browser and closes its pages. A successful screenshot returns its absolute path.

### Navigate code or edit a notebook cell

For JavaScript or TypeScript, ask “Find the definition of this function, then show who calls it and which functions it calls.” Desktop’s `lsp` uses the bundled language server by default. `workspaceSymbol` searches the project containing `file_path` by name. `incomingCalls` and `outgoingCalls` take the file and the cursor on the symbol, with one-based `line` and UTF-16 `character`. The bundled TypeScript server reports `LSP_UNSUPPORTED_OPERATION` for `diagnostics`. Use the project’s type-check command for compiler errors. Other languages need a configured server for their file extension.

For an existing Jupyter nbformat 4 `.ipynb`, ask “Read the notebook and insert a Markdown introduction before the first cell.” `notebook_edit` takes exactly one selector, an existing `cell_id` or a zero-based `cell_index`. Insert goes before the selected cell, or appends at the cell count. Replace supplies the complete new source. Replacing code clears that cell’s outputs and execution count. Delete removes the selected cell. These edits preserve other cells and never start a kernel or run code.

## How it works

- **Per-turn triage + five anchors** — implementation requests and changed context re-enter the loop (large task / small implementation / read-only); the five-anchor pass is a protocol self-check at milestones, plan forks, or repeated lack of progress, not runtime enforcement before every action.
- **PM first** — complex tasks go to a project-management expert (decomposition, dependencies, acceptance criteria) before any delegation.
- **Delegation only** — implementation is always delegated (merged expert roster first — bundled core + enabled sources — with the bundled expert-prompt library as fallback); the orchestrator only verifies read-only.
- **Taskboard + message bus** — two zero-dependency Python tools: a dependency-DAG task scheduler and a mailbox bus so parallel experts hand off full output on disk while replying with short summaries.
- **Delivery gate** — independent reviewer (≠ implementer, ≤2 rework rounds) then a PM checkpoint before any commit/delivery.
- **Experience pool** — ≤3 reusable lessons captured per task and injected into future task briefs.
- **Native expert tools** — `list_experts` (browse the merged roster, compact/expanded modes), `summon_expert` (single white-paper summon: persona injected via sanitizePersona, resolution exact → aliases → unambiguous title, shadowed/disabled rejected, 8K-char task cap), and `summon_experts` (batch ≤8, concurrency 4, partial-success semantics). Submit independent ready tasks together. Sequence overlapping writes and unfinished dependencies; recorded write scopes coordinate work but do not lock files. `readOnly` declares a genuinely read-only task; it is not a permission sandbox. Recursion protection: spawned sub-agents get a six-entry `toolFilter` deny list (no expert-tool re-summoning, no `subagent`/`subagent_fork` nesting, no `workflow`) with the tool schema default depth 3 as a backstop — one level of delegation, no runaway expert trees.
- **Per-expert lesson pool & persona method layering** — summon auto-appends a per-expert lesson hint (≤2000 chars, character-level truncation) from `expert-lessons/<slug>.md`; supported persona method files can provide an on-demand deep-read pointer with a full-text fallback. `list_experts` marks cross-source conflicts/shadowed entries explicitly, and custom-expert deletions support cleanup.

## What's new in v2.8

- **Delegation safety gates** — the plugin records an origin chain, can report dispatch oscillation, and can use taskboard artifact ownership and an opt-in per-cwd write lock. An explicit implementation binding (`T<n>`) is stricter: it requires one uniquely located taskboard entry that is `ready`, has an empty owner, has only completed dependencies, and is successfully claimed with CAS before the expert starts; a failed check refuses the summon with zero spawn. Read-only tasks, PM-only planning, and dispatches without an explicit task ID are separate protocol paths. Optional idle reclaim only claims ready/unowned work; it never summons an expert.
- **Per-expert profiles & prompt slimming** — `~/.dsh/expert-profiles.json` (global) and `<cwd>/.dsh/expert-profiles.json` (project override) are read at every summon. A missing file keeps default behavior; a malformed file, missing `experts` root, unknown profile field, or misspelled tool field rejects the summon before spawn. A valid empty configuration uses `{"experts":{}}`. Ordinary explicit `tools.allow` is rejected with `expert_tool_allow_unsupported` when reliable enforcement is unavailable; Claude-format experts retain their restricted child allowlist. Deny rules and prompt slimming remain supported; MCP server allowlists require `tools.schemas()` and warn without applying when enumeration is unavailable. `skills` remains prompt-only, and an empty allowlist never widens access.
- **Review-backlog closure** — the 14-item v2.7 review ledger is fully dispositioned: `taskboard.py --json` structured envelopes, the bus mailbox-root convention, archive same-second collision suffixes, `unrecoverable` upgrades for view-ahead/corrupt-archive states, and four documented written rulings.
- **Compatibility** — the current client version is the root `package.json` version `0.2.2-rc.7`; the plugin package declares version `2.9.8`. Use each package's `engines` and peer-dependency ranges as the compatibility source of truth; historical alpha test notes are not current rc.7 acceptance evidence.

### Tool budget and idle reclaim

`DSH_EXPERT_TOOL_BUDGET` is off by default and applies only to taskboard execution commands (`claim`, `progress`, `heartbeat`, `done`, `fail`, `own`, and `vote`) counted per task and expert from the event stream. It does not limit reading, shell commands, model calls, or other orchestration commands; `done` and `fail` remain delivery exits. `DSH_EXPERT_IDLE_RECLAIM=1` is a separate opt-in that claims ready, unowned tasks at an idle edge without summoning an expert. Reclaim and re-dispatch require the orchestrator to inspect the current owner and board state; they do not turn a claim into an implementation run.

## What's new in v2.7

- **Crash-safe orchestration state (WP-4b)** — the taskboard is event-sourced (append-only event stream as authority, dual-layer integrity hashes, deterministic crash replay); the bus filters by dispatch generation with a tri-state verdict and supports incremental reads (`--since-seq`); a watchdog adopts orphaned experts when their completion evidence is already on the bus. `summon_expert` can resume interrupted expert runs as durable continuations on new-generation hosts (ruling Q2=2A — old hosts keep one-shot behavior; `DSH_EXPERT_RESUME=0` disables).
- **Quality gates (WP-5)** — PM plans stage as `draft` until approved (`create --draft` / `approve`); `--kind review` subtasks require explicit verdicts with findings validation, auto-repair routing, and an `escalated` terminal state; multi-reviewer tasks (`--quorum-m`, default 3, ruling Q3=3A) reach a verdict only with ≥m same-direction votes and zero reverse votes, with ballot resets on every return-to-`ready` path.
- **File-layer experts & zero-token gestures (WP-6)** — expert personas resolve through project > global > bundled `.md` file layers (ruling Q4=4A) with runtime re-read; `/expert-<name>` gestures inject the 11 core experts with zero model invocations (see the section below).

## What's new in v2.6

- **Taskboard concurrency** — writes support `--expected-revision`; a stale revision returns a named error without changing the board. POSIX uses `fcntl` and Windows uses `msvcrt` to serialize validation and writes; unavailable backends or Windows lock acquisition failures reject the command. Any nonempty `TASKBOARD_DISABLE_FLOCK` explicitly disables locking and atomic CAS. Revoked task attempts cannot report completion; corrupted boards return `unrecoverable`, and dependency cycles are rejected before write.
- **At-least-once message bus** — the bus cursor advances only after a success receipt (a crash mid-delivery re-delivers); messages from revoked attempts are archived on read, never shown in the inbox; an inbox with only expired messages returns an explicit skip-round hint.
- **Opt-in commit check** — a zero-dependency `commit-msg` hook installs only on explicit request and checks the task ID, that referenced tasks are running, and declared file scope. It is a collaboration aid, not a general authorization platform; other verification commands are separate.
- **Auto-claim on dispatch** — for an explicit implementation binding such as `T3`, `summon_expert` requires one uniquely located `.expert-taskboards/*.json` board, a `ready` task with empty owner and completed dependencies, and a successful CAS claim before the expert starts. Any failed prerequisite refuses the summon; read-only tasks, PM-only planning, and dispatches without an explicit task ID use their separate paths.
- **Plugin configuration** — the deployment row exposes live controls for advisory task claims and expert receipt size. See [Deployment](#deployment).

## Deployment

This bundle is supplied by the BaiLan client as `bailan-expert-orchestrator`; pick **白岚专家提供** in the session preset picker. The session id and runtime directory remain `expert-orchestrator`. No upstream plugin install, support, or update entry is provided.

After upgrading Desktop, restart the client and open a new **白岚专家提供** session. The orchestrator and newly summoned experts can use `browser` to open pages, click, fill forms, and take screenshots. An expert profile can exclude `browser` with `tools.deny`; an ordinary profile `tools.allow` list is rejected when the host cannot enforce it. A resumed expert keeps the restrictions saved at its original summon. Summon it again to apply current profile settings.

The taskboard and message bus use `python3` in standalone installations. Desktop supplies an explicit interpreter through `DSH_EXPERT_ORCHESTRATOR_PYTHON`; ASAR paths resolve to the corresponding `.asar.unpacked` scripts. The desktop packager must unpack both Python tools. The bundled `trim-cli` wrapper and binary are not part of this package.

In **Plugins → 白岚专家提供**, open the row labelled `dsh-expert-orchestrator` to change advisory auto-claim (`autoClaim`, on by default) or the receipt limit (`expertTools.maxResultBytes`, 32768 bytes by default, minimum 4096). Save applies both to the running tools. Turning off auto-claim skips advisory claims on read-only dispatches and on tasks explicitly asking a project manager to plan only. Implementation tasks with an explicit `Tn` still require a successful claim before dispatch. `DSH_EXPERT_AUTOCLAIM=0` also disables advisory claims. To select a provider, set `expertTools.provider` on the deployment row and reload the plugin (default `spawn`). Installations without a compatible host schema still use their profile values. Manage sources and custom experts under **Settings → Expert sources**.

### How the preset is registered (v2.5.0+)

**Current compatibility** — the client root package is `0.2.2-rc.7`, and this plugin package is `2.9.8`. The package manifests own the DSH and `@deepseek-ai/dsh-tools` compatibility ranges. Historical alpha test notes are not current rc.7 acceptance evidence. After upgrading Desktop, restart the client and open a new **白岚专家提供** session.

Since DSH **0.1.7-alpha**, agent presets are **declaration rows carried by bundle patches** — a `preset-<id>` row named `@deepseek-ai/dsh-agent-preset` whose `config.plugins` holds the full Cordis entry list. The legacy `~/.dsh/.agent-presets/<id>/` directory (`preset.yml` + `agent.cordis.yml`) is **no longer read by anything**: a preset deployed only as that directory never appears in the preset picker. This plugin therefore declares the preset inline in its own bundle patch (`cordis.patch.yml`, row `preset-expert-orchestrator`), so a normal plugin install is sufficient — installing the bundle, restarting DSH, and the preset shows up in the session mode picker. The deployed `~/.dsh/.agent-presets/expert-orchestrator/` directory remains the preset's **runtime data root** (skills, experts, lessons, expert sources); the declaration's `skill-filesystem` row resolves it with the same `DSH_HOME || ~/.dsh` formula the deployer uses. Continuable expert sessions save their exact persona and tool restrictions under `summon-presets/`; after the temporary declaration is released or the host restarts, cold resume rebuilds that composition without adding it to the preset picker. Sessions created before this record existed must be summoned again.

After install, only the **11 bundled core experts** ship in `skills/expert-orchestration/experts/`. The four upstream expert source packs are **not** bundled — download and enable them from the plugin's settings page (**Expert sources**): the host runtime fetches via the GitHub direct or CDN mirror channels and verifies sha256 (pinned archive hashes) before unpacking anything. Install-time security scans (credential-leak + prompt-injection patterns) are tiered by origin: for **registry sources** (sha256-pinned), a scan hit raises a warning and proceeds only after explicit user confirmation — never auto-rejection; **custom/local-path sources** outside the registry are hard-rejected on a hit; symlinks are always skipped and logged, never a rejection on their own.

Expert management is per-expert: any single expert inside an installed source can be disabled individually (files stay, re-enable anytime), and the settings page lets you create/edit/soft-delete up to **200 custom experts** — custom experts rank just below bundled-core and take precedence over source-pack duplicates when chosen as the dedup representative; built-in and source-pack experts are read-only references (copy to a custom expert to modify); custom prompts are user-written, skip third-party source scanning, and are subject to length limits. The copy-source picker uses the shared, themed menu with viewport-limited scrolling; long expert names and source URLs stay within the settings content column.

The deployer never deletes anything in the target directory. It refreshes protocol files when the deployment revision changes. Restarting on the same revision preserves local edits. The deployer treats `lessons.md` and `expert-sources/` (downloaded source packs + merged roster view) as user data (add-only).

### Composer expert picker (BaiLan client)

Instead of writing "summon the X expert" in every message, the **专家** (Experts) button in the composer toolbar pins experts or a team to the **current session**:

- **Pick experts** — tick entries from the merged roster (bundled core, enabled sources, custom experts), at most 8 at a time (the `summon_experts` batch cap).
- **Pick a team** — save a group of experts as a named team and select it in one click. A team holds 1–8 members, at most 50 teams exist, names are capped at 40 characters and descriptions at 500; teams are visible to every session and stored in `expert-sources/teams.json` under the runtime directory, which the deployment refresh never overwrites.
- **How it applies** — the selection is scoped to that session and reaches the orchestrator as runtime context ("this session has these experts assigned"). Just state the task afterwards: several experts go through `summon_experts`, a single one through `summon_expert`; with a team selected the orchestrator may summon only the members relevant to the task rather than the whole team every time. Batch independent, ready tasks together; order overlapping writes and unfinished dependencies. Write scopes coordinate ownership rather than locking files, and `readOnly` declares read-only work rather than restricting permissions. Changing or clearing the selection takes effect from the next message.
- **Limits** — a disabled, renamed, or removed expert shows as unavailable in the picker and is left out of the orchestrator hint; a summoned expert's own session never inherits the selection; only the 200 most recently updated session selections are kept on disk.

When `background` is omitted, native calls wait for results and PTC `run_code` calls return a background `jobId`. Successful results from either caller are complete JSON: a single result contains `expert`, `answer` and `execution`; a batch retains per-expert outcomes under `results`. Both include `delivery` byte metadata. When the Host runs an expert in an isolated Git worktree, its `diagnostic` reports the path, branch and cleanup outcome. Read this field on the single receipt or on the corresponding batch item. It counts toward the receipt budget. Either caller may set `background: true` to continue independent work or `background: false` to wait for the complete result. Background delivery requires the Host jobs and collection tools; missing services fail explicitly. The dispatching turn accepts steering and cancellation. After the completion notice, collect results with `job_output({ job_id: jobId })`; use `job_kill` to cancel. After a cancellation settles, `job_output` can retrieve the Host’s final checkout diagnostic and any completed batch items. If the program times out before displaying the ID, find accepted work with `job_list` rather than dispatching it again. A standalone safety-interruption or refusal ends that assignment without rewriting, retrying or reassigning it.

`expertTools.maxResultBytes` limits the plugin’s entire result JSON in UTF-8 bytes, including metadata: default 32 KiB, minimum 4096. PTC `run_code` can add formatting when it displays the returned object. Return `JSON.stringify(result)` to display the compact JSON text. When `delivery.truncated` is true, follow `delivery.spill.retrievalHint` to retrieve the complete saved result before evaluating the answers; failure to save an optional line-readable copy retains the original result reference, while failure to save that original result remains an error. `execution` reports the request-header values for the activation that produced the outcome, including a cold-resumed activation; `null`/`unknown` remains unobserved and does not confirm a server reasoning budget. Ordinary experts explicitly select the parent’s tool mode through their presets; imported Claude-format experts retain restricted native tools.

### Creation identity and read-only access

The root `expert-identity` row owns the `expertIdentity` service and the independent `bailan_expert_identity` Storage domain (version 1). Each new summon snapshots the definition actually selected by the resolver: `source`, `file`, nullable `name`/`title`, and file-layer `layer`/`path` when supplied. A file expert retains source `.file-layer`, its authoritative filename and resolved path. An alias or display label never becomes identity. After an activation returns its concrete `childId` (or legacy `id`), the plugin commits the actual parent Session and available tool-call and registry-issued job IDs. One batch job can bind several children. Direct results and background receipts wait for binding admission; background work continues after admission.

The read-only namespace provides `read(childSessionId, signal)` returning an entry or `null`, and `watch(parentSessionId, signal)` yielding an initial complete `{ entries }` snapshot and complete post-commit snapshots. Every release checks the current principal’s access to both parent and child and verifies the saved association against actual Session metadata, or the parent’s external-child catalog. Access invalidation also removes revoked entries from an idle watch. Disconnect and service unload release subscriptions. This metadata is not formal Agent Teams membership and adds no model prompt or Session event.

### Identity limitations and persistence

Creation identity never re-resolves during a resumed turn or history read. Cancellation, refusal and execution failure retain a committed binding; an equal repeated bind is a no-op and a conflicting identity is rejected. Missing records, historical sessions, and provider receipts without a concrete child ID remain unknown. A crash between activation receipt and sidecar commit leaves an unknown entry, not reconstructed history. Missing identity services on a current activation host reject summons; legacy `start` hosts without this capability report unknown identity. A failed binding stops/releases the admitted child and reports the write failure, including a cleanup failure if teardown also fails.

The domain owns strict record validation and format versioning separately from core Session and subagent descriptor formats. Malformed records and unsupported versions refuse to open without overwriting, deleting or migrating the stored document. Reads refuse replaced Session lifecycles; they do not infer identity from a preset, label, or later expert-file contents. No existing Session-format generation is changed.

**Where summoned experts show up**: an expert runs as an ordinary subagent (its session is labelled `expert:<name>`), not as a teammate of the client's Agent Teams feature, so it is not part of that panel's member roster. A BaiLan client with Agent Teams enabled lists the session's summoned experts in a separate "子智能体" (Subagents) section of the panel, with their run state and a click-through to each conversation. Local experts can read the root Team board. For a follow-up, use the target returned by the Team’s `list_agents` tool with `send_message`.

In Agent Teams, the project-board selector lists boards from the current local session workspace. Select the board before reading a task identifier such as `T1`. Refresh reads the selected board’s event log, including when its saved view is stale. The Host accepts owner requests and checks both the board and its sidecar against the workspace.

### Zero-token expert gestures (v2.7): /expert-<name>

The 11 bundled core experts are registered as **modelInvocable:false host skills** (`skills/expert-gestures/expert-<name>.md`, generated from the bundled-core roster together with the preset declaration by `scripts/gen-preset-declaration.mjs`). Type `/expert-<name>` directly in your message (e.g. `/expert-backend-engineer`, `/expert-tech-writer`) and the host pre-step hook **deterministically injects** the matching gesture skill — zero model invocations, no model decision step (such skills never appear in the model skill catalog, and the model cannot invoke them through the skill tool, so they add no catalog token overhead).

After the injection, the persona is still resolved live through the file-layer-first chain: **project `<cwd>/.dsh/experts/<name>.md` > global `~/.dsh/experts/<name>.md` > bundled `skills/expert-orchestration/experts/<name>.md`** (exact name match only). These gestures read native expert files. Use `summon_expert` for `.claude/agents` definitions. File edits take effect on the next use. If none of the three layers matches, the gesture fails loudly instead of improvising an expert from memory.

Scope and conflict resolution: the gesture **covers only the stable roster** — file-layer experts (freely created/edited) and source-pack experts (managed per source) are never registered. Name conflicts with existing skills are resolved deterministically by the host (within a layer, ascending rank: project `.dsh/skills`=100 < project `.agents/skills`=200 < this preset's gestures=300 < global `~/.dsh/skills`=400 < `~/.agents/skills`=500; across layers the nearest layer wins outright; losers are dropped with a warning) — a user's project-level skill with the same name deterministically outranks the gesture. The gesture layer activates when the deployment marker refreshes; use the current client package checks for release validation.

### Local source self-deploy (optional)

The BaiLan client mounts the deployer through the bundle patch; no manual composition entry is needed.

Only if you want to load the plugin from a local source checkout, patch the host layer instead (same mechanism as dsh-onebot): insert the following into `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: expert-orchestrator-deploy
      name: '/absolute/path/to/bailan-expert-orchestrator/lib/index.js'
```

When the deployment revision changes, the deployer refreshes its declared PROTOCOL files, including the preset, orchestration instructions, Python tools, bundled core experts and package documentation. It preserves lessons and runtime expert-source data. A host-layer local mount is not overwritten; the complete refresh list is the `PROTOCOL` array in `lib/index.js`.

Migration note for existing installs: if you previously added an `expert-orchestrator-deploy` entry manually in `agent.cordis.yml`, migrate it to the host-layer `cordis.patch.yml` before upgrading — otherwise a deployment-revision refresh will overwrite that entry with the factory copy, silently breaking the local mount.

## Expert source projects

Expert content beyond the 11 bundled core experts comes from four MIT-licensed upstream projects. All four are registered in `skills/expert-orchestration/source-registry.json` and referenced **verbatim — file names and contents unchanged** (files are unpacked as-is; attribution lives in [NOTICE](NOTICE)):

| Project | License | Adoption in this plugin | Pinned files |
|---|---|---|---|
| [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) | MIT | **Optional source** — fetched only when selected | 171 (`categories/**/*.md`) |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | **Optional source** — fetched only when selected | 202 (`plugins/*/agents/*.md`) |
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | MIT | **Standalone source pack** — installed whole as an independent source | 274 (`*/*.md`) |
| [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) | MIT | **Standalone source pack** — installed whole as an independent source | 273 (`*/*.md`) |

Counts are the unpacked file numbers actually selected at each pinned ref after applying the registry `include`/`exclude` patterns (verified against the pinned archives' sha256).

No source is downloaded automatically and no upstream plugin release fallback is used. User-selected sources download through the GitHub direct or CDN mirror channels with sha256 verification and tiered install-time security scanning (tiering rules see the deployment section above); installed sources appear in the merged expert roster as `source-name / original-name`, and cross-source duplicate names coexist with explicit source labels. All upstream projects are MIT-licensed; expert texts remain copyrighted by their authors, redistribution here follows MIT with attribution.

**Recommended configuration (Chinese-language users):** enable **awesome-claude-code-subagents + agency-agents-zh** as the source set — together with the 11 bundled core experts they cover the common routing table entries with Chinese-native expert texts; add the other sources only when you need them. **Decoupling statement:** this plugin no longer depends on `dsh-agency-agents` — the merged expert roster (bundled core + enabled sources) is the primary supply for expert selection; the protocol is fully usable with `dsh-agency-agents` uninstalled, and when it is installed its roster counts as an additional source the protocol does not require.

## Credits

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- [MichengAI/dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) — optional Agency expert roster (coexistence supported, not a dependency)
- [Asher-2000/dsh-expert-mode](https://github.com/Asher-2000/dsh-expert-mode) — inspiration for the five-anchor check, experience pool, independent review, taskboard and message bus
- [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) · [wshobson/agents](https://github.com/wshobson/agents) · [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) · [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) — imported expert library sources (MIT)

MIT © mario841859784
