---
description: "Create and enter a retained Git worktree under the calling Session file policy."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-worktree

English | [中文](README.zh.md)

## Summary

Create an isolated checkout from a local commit and continue the same Session in it, or explicitly isolate selected local subagent providers. Each operation creates a new named branch and leaves the source checkout intact. The existing sandbox governs all writes. Manual creation always retains its files and branch.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the service alongside `workingDirectory`, `fs`, `subprocess`, `sandbox`, and `sandboxPolicy` providers. Add the tool package when models need the operation.

```yaml
- name: '@deepseek-ai/dsh-experimental-worktree'
- name: '@deepseek-ai/dsh-experimental-tool-worktree'
```

`ctx.worktrees.create(agent, { name?, from? }, signal?)` creates a new branch and checkout, then enters the canonical checkout directory through `ctx.workingDirectory.set`. `from` resolves to a local commit before creation and defaults to `HEAD`; staged, unstaged, untracked, and ignored source files are not copied. `baseCommit` reports the resolved commit object name; repository-local replacement refs still apply to the checked-out content. Checkout disables configured Git clean, smudge, and process filters without changing repository configuration. An existing branch or checkout path is an error. The returned record contains `path`, `branch`, `baseCommit`, and `repositoryRoot`.

The default checkout directory is `<current checkout root>/.agents/worktrees/<name>`. The returned `repositoryRoot` is the top-level directory of the caller’s current checkout; when it is a linked checkout, the pool is nested inside it. Omitted names use `worktree-` plus a UUID. The service writes a `.gitignore` containing `*` and a trailing newline only when its allocation creates the pool; existing files and ignore rules are preserved. Relative `directory`, generated `namePrefix`, executable choices, and process limits are configurable in the [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-experimental-worktree).

### Opt in local subagents and Teams

`subagentProviders` defaults to an empty list. To isolate selected providers, register distinct provider names and mount this service in their common parent scope. The isolation hooks activate when `sessions`, `sessionProjections`, and `subagents` are available. Loader entry order is independent of that activation.

```yaml
- name: '@deepseek-ai/dsh-subagent-spawn-in-process'
  config:
    providerName: isolated-spawn
- name: '@deepseek-ai/dsh-subagent-fork-in-process'
  config:
    providerName: isolated-fork
- name: '@deepseek-ai/dsh-experimental-worktree'
  config:
    subagentProviders: [isolated-spawn, isolated-fork]
```

Select `isolated-spawn` or `isolated-fork` through the normal subagent/Team provider setting. No manual `create` call or parent directory switch is needed. The awaited child initialization creates a checkout from the inherited directory's committed `HEAD`, changes only the child directory, and refuses the child start if setup fails. Neither source dirty files nor additional write grants are inherited by this operation. Existing providers not listed here continue to share their inherited directory.

After the child stops and its work drains, cleanup removes the service-created checkout and unchanged branch only when the checkout has no changed, untracked, or ignored files and `HEAD` remains the recorded baseline. New commits, local files, changed branch/registration, denied cleanup, cancellation with work, and uncertain outcomes retain the checkout. Cleanup never forces removal and never merges. The result diagnostic and runtime-owned parent settlement notice report the path, branch, and recorded outcome without attributing that text to the child model.

Open the `Worktree review:` line in the result's `diagnostic`, including an expert result collected with `job_output`. Its JSON reference gives the private spill locator, byte count, and retrieval instructions. The review identifies the child, branch, original baseline, checkout state, and host-reported stop reason. When the spill store is absent, saving fails, or the metadata alone exceeds the budget, the diagnostic gives the reason and the checkout location.

The report compares tracked files in the checkout against the original baseline, including commits, additions and deletions. A different staged version has `basis: "index"`. An untracked file gets a patch only when Git lists it and the child's successful `write` or `edit` recorded its path inside this checkout. Other untracked files contribute only a count. Ignored files, submodule contents, binary bodies and symlink targets stay out of the review. `partial` identifies omissions and `unavailable` identifies a failed inspection. Review up to 32 file versions and 32 test jobs per child. `maxOutputBytes` also limits the entire UTF-8 JSON document (65,536 bytes by default). Oversized patches remain in the checkout.

Test evidence comes from this child's recorded `bash` and `pwsh` jobs. Recognized simple invocations include Node's test runner, Vitest in run mode, `pytest` and `npm/pnpm/yarn test` with supported flags and relative test paths. Each entry identifies the command, job and event sequence. A confirmed exit code of zero records `passed`. A nonzero exit records `failed`, a killed job records `cancelled`, and a missing or uncertain exit records `unconfirmed`. `none-recorded` means the host has no qualifying record, including when no tests ran. Compound commands, raw output and inherited events are excluded. Collecting the review never runs a test.

The child log stores `plugin:worktree/isolation` records, including checkout identity and cleanup outcome. If the final lifecycle record cannot be flushed, the result diagnostic explicitly says cold resume is not confirmed; cleanup is not forced to compensate. A cold resume verifies and reuses a retained checkout; it does not create a replacement or silently fall back to the parent's directory. A removed, missing, replaced, or damaged checkout refuses resume; start a new child instead. Orderly child shutdown uses the same cleanup. If this plugin or its process is stopping before cleanup can run, it conservatively retains the checkout; abrupt process exit can leave the last state `active`, which is verified on the next resume. Keep the isolation plugin mounted when resuming its children.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Git and directory allocation run through the mounted subprocess and sandbox providers with the calling Session's existing file policy. Creation does not widen write access to the destination or shared Git administration directory. Directory creation claims the destination exclusively; cancellation and failed setup can leave retained artifacts, whose path appears in the error. Service disposal aborts pending operations and waits for their settlement.

| Source | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Resolve the source revision, create the checkout, and publish the new working directory |
| [`src/process.ts`](src/process.ts) | Confine literal argv, cap output, and await process termination |
| [`src/directory.ts`](src/directory.ts) | Claim the destination and initialize a newly created pool's ignore file |
| [`src/isolation.ts`](src/isolation.ts) | Initialize selected children, conservatively settle checkout ownership, and append result diagnostics |
| [`src/isolation-state.ts`](src/isolation-state.ts) | Validate and project child-owned lifecycle records across fork and resume |

Git remains authoritative for checkout registration and the working-directory service for Session directories. The host-only isolation projection reconstructs allocation identity and the latest cleanup outcome from the child log; it excludes fork ancestors.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Worktree subsystem](../../../docs/subsystems/worktrees.md) — request, result, and service reference.
- [Working directory](../../session/working-directory/README.md) — recorded Session directory and directory changes.
- [Worktree tool](../tool-worktree/README.md) — model-facing creation.
- [Subprocess](../../subprocess/subprocess/README.md) — process ownership and execution worlds.
- [Creation decision](../../../.agents/notes/implemented/feature/2026-09-13-explicit-worktree-creation.md) — retained checkouts and existing write grants.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the worktree tool result, the child’s recorded working directory and the parent’s checkout cleanup report.

#### KV Cache effect

Directory and settlement messages append tokens for the checkout path, branch and cleanup outcome. The existing system prefix remains reusable, and lifecycle records stay in the Session log.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Retained artifacts** — manual creation and failed setup retain artifacts. Child isolation removes only demonstrably empty allocations. Retained work requires explicit review and user-controlled integration or removal; there is no auto-merge.
- **Resume availability** — an automatically removed empty checkout makes that isolated child non-resumable. Retained children require this plugin and the original checkout/branch; removing the opt-in does not relocate them. Process loss does not run cleanup.
- **Local revisions only** — creation does not fetch commits or missing partial-clone objects, initialize submodules, install dependencies, or copy uncommitted files. On Git that meets the execution requirements, missing local objects cause creation to fail.
- **Filtered representations** — checkout skips configured filters to avoid executing repository-configured programs or triggering implicit downloads. Git LFS pointers and encrypted blobs stay in their stored representation; hydration or decryption is a separate user-controlled operation.
- **Execution requirements** — the subprocess provider must offer Git and Node in the same execution world as the filesystem provider. Git must honor `GIT_NO_LAZY_FETCH`, which Git 2.45 and the 2.39.4, 2.40.2, 2.41.1, 2.42.2, 2.43.4, and 2.44.1 maintenance releases do; older releases ignore it and proceed instead of failing, so creation can fetch missing partial-clone objects from a promisor remote. The `git --no-lazy-fetch` option would reject these releases, but it exists only in Git 2.45 and later and also rejects the patched maintenance releases. The existing sandbox must permit all checkout and shared Git metadata writes.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The sandboxed Node child supplies exclusive directory creation, which the [filesystem service](../../fs/fs/src/index.ts) does not expose, and identifies whether this service created the pool. The filesystem contract permits bare providers such as [fs-local](../../fs/fs-local/src/index.ts) to ignore `sandboxPolicy` on writes; `createIfAbsent` protects a file but neither enforces permissions nor identifies who created its directory. Keeping directory allocation and ignore-file creation under the same process sandbox as Git preserves refusal of existing checkout paths and the condition for creating `.gitignore`.

</details>
