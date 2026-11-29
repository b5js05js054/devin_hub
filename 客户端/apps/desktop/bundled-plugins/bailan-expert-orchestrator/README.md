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

`tools` and `disallowedTools` accept whole, case-sensitive tool names in a YAML list or a comma-separated string. An imported expert can use only tools available to the parent and permitted by its definition. Both user and project BaiLan expert profiles can further restrict tools and MCP servers. A denial in either profile takes precedence. Every imported expert calls its allowed tools directly in `native` mode and cannot call `run_code`, even when the parent uses PTC. Other BaiLan experts inherit their parent’s tool mode. The example can only read and search files. `tools: []` permits no tools.

If a PTC parent uses an older `spawn` provider that lacks support for child presets, BaiLan rejects the summon. Use a client with expert preset support to run the imported definition.

A `Bash` grant allows the shell tool (`pwsh` on Windows). A command rule such as `Bash(git status)`, an unknown tool, or an unsupported field such as `hooks`, `permissionMode` or `mcpServers` disables that definition. A string `model` produces a notice and leaves model selection to BaiLan. `color` has no effect.

### Check a local webpage

On Windows Desktop, the first `browser` call from the orchestrator or a newly summoned expert with browser access opens a visible Chrome or Microsoft Edge window by default. The `standard`, `ptc` and `cordis` desktop presets also open a visible window on first use. Install either browser locally. For example, ask “Open my running preview, click its Help link, and return a screenshot.” Each session controls its own browser window. Your personal tabs and Desktop sidebar tabs stay separate.

To start headless, ask for `headed: false` on the first call. These `browser` arguments capture a local preview already running at the example address.

```json
{"commands":[["open","http://127.0.0.1:5173"],["screenshot","preview.png"]],"headed":false}
```

Omitting `headed` keeps the current mode. Setting `headed: true` shows the window. Switching modes restarts that session’s browser and closes its pages. A successful screenshot returns its absolute path.

### Navigate code or edit a notebook cell

For JavaScript or TypeScript, ask “Find the definition of this function, then show who calls it and which functions it calls.” Desktop’s `lsp` uses the bundled language server by default. `workspaceSymbol` searches the project containing `file_path` by name. `incomingCalls` and `outgoingCalls` take the file and the cursor on the symbol, with one-based `line` and UTF-16 `character`. The bundled TypeScript server reports `LSP_UNSUPPORTED_OPERATION` for `diagnostics`. Use the project’s type-check command for compiler errors. Other languages need a configured server for their file extension.

For an existing Jupyter nbformat 4 `.ipynb`, ask “Read the notebook and insert a Markdown introduction before the first cell.” `notebook_edit` takes exactly one selector, an existing `cell_id` or a zero-based `cell_index`. Insert goes before the selected cell, or appends at the cell count. Replace supplies the complete new source. Replacing code clears that cell’s outputs and execution count. Delete removes the selected cell. These edits preserve other cells and never start a kernel or run code.

## How it works

- **Per-turn triage + five anchors** — every user message re-enters the loop (large task / small implementation / read-only); the five-anchor self-check runs before every action (review | converge | anti-drift | collaborate | resources) to prevent cross-turn drift.
- **PM first** — complex tasks go to a project-management expert (decomposition, dependencies, acceptance criteria) before any delegation.
- **Delegation only** — implementation is always delegated (merged expert roster first — bundled core + enabled sources — with the bundled expert-prompt library as fallback); the orchestrator only verifies read-only.
- **Taskboard + message bus** — two zero-dependency Python tools: a dependency-DAG task scheduler and a mailbox bus so parallel experts hand off full output on disk while replying with short summaries.
- **Delivery gate** — independent reviewer (≠ implementer, ≤2 rework rounds) then a PM checkpoint before any commit/delivery.
- **Experience pool** — ≤3 reusable lessons captured per task and injected into future task briefs.
- **Native expert tools** — `list_experts` (browse the merged roster, compact/expanded modes), `summon_expert` (single white-paper summon: persona injected via sanitizePersona, resolution exact → aliases → unambiguous title, shadowed/disabled rejected, 8K-char task cap), and `summon_experts` (batch ≤8, concurrency 4, partial-success semantics). Recursion protection: spawned sub-agents get a six-entry `toolFilter` deny list (no expert-tool re-summoning, no `subagent`/`subagent_fork` nesting, no `workflow`) with the tool schema default depth 3 as a backstop — one level of delegation, no runaway expert trees.
- **Per-expert lesson pool & persona method layering (v2.4.0)** — summon auto-appends a per-expert lesson hint (≤2000 chars, character-level truncation) from `expert-lessons/<slug>.md`; persona frontmatter `method:` + `<!-- methods-cut -->` split injects a slim persona with an on-demand deep-read pointer (top-5 bundled-core experts layered, fail-safe full-text fallback; gated by a pre-registered A/B experiment, archive in `docs/internal/experiments/`); `list_experts` marks cross-source conflicts/shadowed entries explicitly, and custom-expert deletions support cleanup. Known limitations: the settings-panel "purge deleted" button UI is pending (RPC contract in place).

## What's new in v2.8

- **Delegation safety gates (WP-7)** — four opt-in/auditable enforcement layers around `summon_expert`: an **origin chain** marker appended to every task brief (repeated (expert, cwd) hops are rejected with the full chain in the error; depth derived from the chain itself; default on, backed by the A/B experiment archive in `docs/internal/experiments/`); **four small gates** — artifact-ownership registry (`taskboard.py own`, named `artifact_owned` conflicts), a non-blocking oscillation warning for A→B→A dispatch loops, an effort-capability preflight, and a per-cwd write lock (`DSH_EXPERT_CWD_LOCK=1`) that rejects a second write expert on the same working directory instead of queueing; a **per-expert tool-call hard budget** (`DSH_EXPERT_TOOL_BUDGET`, default off) with event-sourced counting (model self-reports never count), three tiers (alarm / wrap-up / interrupt — delivery exits are never refused) and `budget <id> [--reset]`; **idle-edge auto re-claim** (`DSH_EXPERT_IDLE_RECLAIM=1`, default off) that claims ready/unowned tasks as owner=编排者 through the regular claim path when the last in-flight expert finishes — claim ≠ dispatch, no expert is ever auto-summoned.
- **Per-expert profiles & prompt slimming (WP-6 remaining)** — `~/.dsh/expert-profiles.json` (global) + `<cwd>/.dsh/expert-profiles.json` (project overrides) tune model / toolFilter allow+deny / skills / MCP servers / effort per expert, re-read at every summon (hot edits take effect on the next summon); toolFilter narrowing never widens the recursion-protection deny list and an empty allow fails closed; persona guidance sections wrapped in `<!-- tools: … -->…<!-- /tools -->` are pruned when every named tool is invisible to that expert.
- **Review-backlog closure** — the 14-item v2.7 review ledger is fully dispositioned: `taskboard.py --json` structured envelopes, the bus mailbox-root convention, archive same-second collision suffixes, `unrecoverable` upgrades for view-ahead/corrupt-archive states, and four documented written rulings.
- **Compatibility** — `engines.dsh` / `@deepseek-ai/dsh-tools` ranges are unchanged since 2.6.0 (re-verified by the static semver matrix in `docs/internal/verification/`); the PROTOCOL refresh manifest stays at 14 items.

### Combining the tool budget (#16) with idle-edge auto re-claim (#20)

Both switches ship **off** by default; if you enable them, enable them **together** — each one covers a gap the other leaves open.

**With #20 on and #16 off.** Every successful idle edge claims `ready`/unowned tasks (≤8 per sweep) as owner=编排者. A claimed task that is not dispatched in time is taken over by the watchdog on the time face (nudge → reclaim back to `ready`, owner cleared) — and the next idle edge re-claims it. That claim → reclaim → re-claim slow loop has **no count cap** in this combination: the budget carry-over backstop exists only when #16 is on, and the watchdog reclaim itself is an orchestration-plane command that never counts toward any budget.

**Why it stays harmless — but only bounded.** Three facts hold it in check: the watchdog time window rate-limits the loop (at most one reclaim cycle per window), the loop is **zero-token** (claim ≠ dispatch — the sweep never summons an expert), and every hop is **visible on the event stream** (event `type=claim`, `args` carrying `{owner, ids}`). It can idle-loop, but it cannot spend tokens and it cannot hide.

**Recommendation.** Also set `DSH_EXPERT_TOOL_BUDGET=1`: re-claims ride the claim path, so the per-(task, expert) counter accumulates across reclaims; the interrupt tier refuses on the spot (`budget_interrupted`), and `budget <id> --reset` is the only way through. Delivery exits (`done`/`fail`) are never refused — an interruption forces a hand-back, it never blocks delivery.

## What's new in v2.7

- **Crash-safe orchestration state (WP-4b)** — the taskboard is event-sourced (append-only event stream as authority, dual-layer integrity hashes, deterministic crash replay); the bus filters by dispatch generation with a tri-state verdict and supports incremental reads (`--since-seq`); a watchdog adopts orphaned experts when their completion evidence is already on the bus. `summon_expert` can resume interrupted expert runs as durable continuations on new-generation hosts (ruling Q2=2A — old hosts keep one-shot behavior; `DSH_EXPERT_RESUME=0` disables).
- **Quality gates (WP-5)** — PM plans stage as `draft` until approved (`create --draft` / `approve`); `--kind review` subtasks require explicit verdicts with findings validation, auto-repair routing, and an `escalated` terminal state; multi-reviewer tasks (`--quorum-m`, default 3, ruling Q3=3A) reach a verdict only with ≥m same-direction votes and zero reverse votes, with ballot resets on every return-to-`ready` path.
- **File-layer experts & zero-token gestures (WP-6)** — expert personas resolve through project > global > bundled `.md` file layers (ruling Q4=4A) with runtime re-read; `/expert-<name>` gestures inject the 11 core experts with zero model invocations (see the section below).

## What's new in v2.6

- **Concurrency-safe taskboard** — every write carries `expected_revision` (CAS optimistic locking; a stale revision returns a named error and never touches the board); task attempt generations reject done/report from revoked attempts; corrupted board files return an explicit `unrecoverable` error instead of a silently empty list; dependency cycles are rejected before write.
- **At-least-once message bus** — the bus cursor advances only after a success receipt (a crash mid-delivery re-delivers); messages from revoked attempts are archived on read, never shown in the inbox; an inbox with only expired messages returns an explicit skip-round hint.
- **Opt-in enforcement plane** — a zero-dependency `commit-msg` hook (message format + task existence + file scope) installs into your repo only on explicit request; verification receipts bind per-file SHA-256 scope fingerprints, so any file change after a receipt invalidates it.
- **Auto-claim on dispatch** — `summon_expert` looks for a single board in `.expert-taskboards/` under the calling session’s current working directory. It claims the task IDs in the brief before the expert starts in that directory. A failed claim adds a hint to the result.
- **Host settings page** — plugin configuration moved onto the host schemastery namespace (插件配置 page) with `expectedRevision` optimistic concurrency on every write; registration is fail-open and never blocks plugin load.

## Deployment

This bundle is supplied by the BaiLan client as `bailan-expert-orchestrator`; pick **白岚专家提供** in the session preset picker. The session id and runtime directory remain `expert-orchestrator`. No upstream plugin install, support, or update entry is provided.

After upgrading Desktop, restart the client and open a new **白岚专家提供** session. The orchestrator and newly summoned experts can use `browser` to open pages, click, fill forms, and take screenshots. An expert profile can exclude `browser` with `tools.deny` or a `tools.allow` list that omits it. A resumed expert keeps the permissions saved at its original summon. Summon it again to apply current permissions.

The taskboard and message bus use `python3` in standalone installations. Desktop supplies an explicit interpreter through `DSH_EXPERT_ORCHESTRATOR_PYTHON`; ASAR paths resolve to the corresponding `.asar.unpacked` scripts. The desktop packager must unpack both Python tools. The bundled `trim-cli` wrapper and binary are not part of this package.

The public **Expert sources** settings section only manages expert sources and custom experts; it does not install or update this plugin. The separate host plugin configuration contains the provider and auto-claim controls.

### How the preset is registered (v2.5.0+)

**DSH compatibility (v2.6.0+; three host version rows as of v2.9.1): `engines.dsh >=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`** — the declaration-row preset mechanism is verified against DSH 0.1.7-alpha.2 and adapted to DSH 0.2.0-rc.1; the 0.2.1-alpha branch was added for the current host line because strict semver never matches a prerelease against a comparator on a different `[major, minor, patch]` tuple. Supported host version rows: **`0.1.7-alpha.2`** (legacy generation — one-shot summon, the resume probe falls back to the legacy continuation track), **`0.2.1-alpha.1`** (the long-running host line), and **`0.2.1-alpha.2`** (current host — supported from plugin v2.9.1: that host removed `SubagentRuntime.start`, so v2.9.0 and earlier cannot register the expert tools there; v2.9.1 switches to the probe-based `startActivation` track). `@deepseek-ai/dsh-tools` peer accepts `>=0.1.6-alpha.1 <0.1.7-0 || >=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`. Verification scope (user ruling 1B): the `0.2.1-alpha.2` host row is covered by static-declaration checks and the two-generation gesture-declaration verification (see the v2.9.1 release-gate record in `docs/internal/verification/`); live host items (summon registration / channel availability) are pending re-test after the release reinstall and a host restart.

Since DSH **0.1.7-alpha**, agent presets are **declaration rows carried by bundle patches** — a `preset-<id>` row named `@deepseek-ai/dsh-agent-preset` whose `config.plugins` holds the full Cordis entry list. The legacy `~/.dsh/.agent-presets/<id>/` directory (`preset.yml` + `agent.cordis.yml`) is **no longer read by anything**: a preset deployed only as that directory never appears in the preset picker. This plugin therefore declares the preset inline in its own bundle patch (`cordis.patch.yml`, row `preset-expert-orchestrator`), so a normal plugin install is sufficient — installing the bundle, restarting DSH, and the preset shows up in the session mode picker. The deployed `~/.dsh/.agent-presets/expert-orchestrator/` directory remains the preset's **runtime data root** (skills, experts, lessons, expert sources); the declaration's `skill-filesystem` row resolves it with the same `DSH_HOME || ~/.dsh` formula the deployer uses. Continuable expert sessions save their exact persona and tool restrictions under `summon-presets/`; after the temporary declaration is released or the host restarts, cold resume rebuilds that composition without adding it to the preset picker. Sessions created before this record existed must be summoned again.

After install, only the **11 bundled core experts** ship in `skills/expert-orchestration/experts/`. The four upstream expert source packs are **not** bundled — download and enable them from the plugin's settings page (**Expert sources**): the host runtime fetches via the GitHub direct or CDN mirror channels and verifies sha256 (pinned archive hashes) before unpacking anything. Install-time security scans (credential-leak + prompt-injection patterns) are tiered by origin: for **registry sources** (sha256-pinned), a scan hit raises a warning and proceeds only after explicit user confirmation — never auto-rejection; **custom/local-path sources** outside the registry are hard-rejected on a hit; symlinks are always skipped and logged, never a rejection on their own.

Expert management is per-expert: any single expert inside an installed source can be disabled individually (files stay, re-enable anytime), and the settings page lets you create/edit/soft-delete up to **200 custom experts** — custom experts rank just below bundled-core and take precedence over source-pack duplicates when chosen as the dedup representative; built-in and source-pack experts are read-only references (copy to a custom expert to modify); custom prompts are user-written, skip third-party source scanning, and are subject to length limits.

The deployer never deletes anything in the target directory. It refreshes protocol files when the deployment revision changes. Restarting on the same revision preserves local edits. The deployer treats `lessons.md` and `expert-sources/` (downloaded source packs + merged roster view) as user data (add-only).

### Composer expert picker (BaiLan client)

Instead of writing "summon the X expert" in every message, the **专家** (Experts) button in the composer toolbar pins experts or a team to the **current session**:

- **Pick experts** — tick entries from the merged roster (bundled core, enabled sources, custom experts), at most 8 at a time (the `summon_experts` batch cap).
- **Pick a team** — save a group of experts as a named team and select it in one click. A team holds 1–8 members, at most 50 teams exist, names are capped at 40 characters and descriptions at 500; teams are visible to every session and stored in `expert-sources/teams.json` under the runtime directory, which the deployment refresh never overwrites.
- **How it applies** — the selection is scoped to that session and reaches the orchestrator as runtime context ("this session has these experts assigned"). Just state the task afterwards: several experts go through `summon_experts`, a single one through `summon_expert`; with a team selected the orchestrator may summon only the members relevant to the task rather than the whole team every time. Changing or clearing the selection takes effect from the next message.
- **Limits** — a disabled, renamed, or removed expert shows as unavailable in the picker and is left out of the orchestrator hint; a summoned expert's own session never inherits the selection; only the 200 most recently updated session selections are kept on disk.

When called through `run_code`, both summon tools return a background `jobId`. The parent continues independent work in the same turn. When the parent reaches the end of its independent work, the dispatching turn stays open until its experts report. Steering continues the same turn, and stopping it cancels its running experts. Use `job_output({ job_id: jobId })` to collect the answer or the batch’s per-expert results. Use `job_kill` to stop the work. If the dispatching program itself times out before returning the ID, `job_list` lists the session’s accepted jobs. For a direct call with one expert, supply the task, its scope and the acceptance criteria. The host delivers the expert’s reply to the parent session. A standalone safety-interruption notice ends that assignment and returns a tool error to the parent. Wait for a background job only when the call returned its ID. A native batch returns each successful expert’s full answer alongside any individual errors.

**Where summoned experts show up**: an expert runs as an ordinary subagent (its session is labelled `expert:<name>`), not as a teammate of the client's Agent Teams feature, so it is not part of that panel's member roster. A BaiLan client with Agent Teams enabled lists the session's summoned experts in a separate "子智能体" (Subagents) section of the panel, with their run state and a click-through to each conversation. Local experts can read the root Team board. For a follow-up, use the target returned by the Team’s `list_agents` tool with `send_message`.

### Zero-token expert gestures (v2.7): /expert-<name>

The 11 bundled core experts are registered as **modelInvocable:false host skills** (`skills/expert-gestures/expert-<name>.md`, generated from the bundled-core roster together with the preset declaration by `scripts/gen-preset-declaration.mjs`). Type `/expert-<name>` directly in your message (e.g. `/expert-backend-engineer`, `/expert-tech-writer`) and the host pre-step hook **deterministically injects** the matching gesture skill — zero model invocations, no model decision step (such skills never appear in the model skill catalog, and the model cannot invoke them through the skill tool, so they add no catalog token overhead).

After the injection, the persona is still resolved live through the file-layer-first chain: **project `<cwd>/.dsh/experts/<name>.md` > global `~/.dsh/experts/<name>.md` > bundled `skills/expert-orchestration/experts/<name>.md`** (exact name match only). These gestures read native expert files. Use `summon_expert` for `.claude/agents` definitions. File edits take effect on the next use. If none of the three layers matches, the gesture fails loudly instead of improvising an expert from memory.

Scope and conflict resolution: the gesture **covers only the stable roster** — file-layer experts (freely created/edited) and source-pack experts (managed per source) are never registered. Name conflicts with existing skills are resolved deterministically by the host (within a layer, ascending rank: project `.dsh/skills`=100 < project `.agents/skills`=200 < this preset's gestures=300 < global `~/.dsh/skills`=400 < `~/.agents/skills`=500; across layers the nearest layer wins outright; losers are dropped with a warning) — a user's project-level skill with the same name deterministically outranks the gesture. The skill declaration-line format and gesture mechanics are verified dimension-by-dimension on both host generations (0.1.7-alpha.2 and 0.2.x; see `docs/internal/verification/`); for an already-deployed preset the gesture layer activates at the next VERSION-marker refresh (restart-level items are flagged as "pending user restart re-test" in that record).

### Local source self-deploy (optional)

The BaiLan client mounts the deployer through the bundle patch; no manual composition entry is needed.

Only if you want to load the plugin from a local source checkout, patch the host layer instead (same mechanism as dsh-onebot): insert the following into `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: expert-orchestrator-deploy
      name: '/absolute/path/to/bailan-expert-orchestrator/lib/index.js'
```

Upgrade semantics: when the plugin `VERSION` changes, the installed package content overwrites the PROTOCOL files (`agent.cordis.yml`, `preset.yml`, `skills/expert-orchestration/SKILL.md`, `skills/expert-orchestration/routing.md`, `skills/expert-orchestration/tools/taskboard.py`, `skills/expert-orchestration/tools/bus.py`, `skills/trim-cli/SKILL.md`, `skills/trim-cli/manifest.json`, `skills/trim-cli/entries`, `skills/trim-cli/reference`, `skills/expert-gestures`), plus `skills/expert-orchestration/experts/` which now ships only the 11 bundled core experts, plus `skills/expert-orchestration/source-registry.json` and `skills/expert-orchestration/roster-aliases.json` — 14 items in total (PROTOCOL refresh). USER_DATA (`lessons.md`, `expert-sources/` — downloaded source packs and the merged roster) is only created when missing and never overwritten; on first run after this version, previously adapted expert copies are migrated once into `expert-sources/legacy-adapted/` (frozen local source, enabled by default) instead of being deleted. A host-layer local mount is not affected by that overwrite.

Migration note for existing installs: if you previously added an `expert-orchestrator-deploy` entry manually in `agent.cordis.yml`, migrate it to the host-layer `cordis.patch.yml` before upgrading — otherwise a VERSION-change refresh will overwrite that entry with the factory copy, silently breaking the local mount.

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
