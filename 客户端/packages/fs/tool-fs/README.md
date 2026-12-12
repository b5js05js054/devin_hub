---
description: "File, image, and Jupyter notebook tools for users and maintainers composing or debugging filesystem access for agents."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-fs

English | [中文](README.zh.md)

## Summary

Use `dsh-tool-fs` to let a model read UTF-8 files with line numbers, read supported images, create or atomically replace files, apply literal edits, and read or edit Jupyter notebook cells. Add `dsh-fs-observation-policy` to require a prior read. Notebook mutations also check the version used to prepare the cell edit. Image reads require durable attachment storage and an image-capable routed model. Choose the sibling discovery package for glob or grep searches.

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

Mount `dsh-execution-world` with the existing filesystem and working-directory services. Each call resolves one captured filesystem and directory through `executionWorlds`; without an explicit selection, relative paths retain the Session's current working directory. Nested calls inherit their root's selection, and provider failures never fall back to Host files. Every read, mutation, observation, and canonical `fs.processPath` result uses that same filesystem. A directory change does not change sandbox permission roots; selected confining providers receive the captured standing policy, while escalation remains limited to the composition's advertised fields and existing approval path.

Mount the tools after a `ctx.fs` backend and, for read-before-write/edit behavior, the policy plugin. The model then gets line-numbered reads, atomic writes and edits, and — with an attachment store mounted — image reads; every result is capped, and failures carry stable codes with recovery instructions.

### Minimal composition

A backend, the policy plugin, then the tools; the attachment store is optional and enables `read_image`.

```yaml
- name: '@deepseek-ai/dsh-fs-local'
- name: '@deepseek-ai/dsh-fs-observation-policy'
- name: '@deepseek-ai/dsh-execution-world'
- name: '@deepseek-ai/dsh-tool-fs'
```

Without the policy plugin, `write` and literal `edit` use the bare provider without an observation guard. A deployment that loads these tools is expected to also load it, so the behavior is read-before-write/edit. `read_image` registers only while a durable `ctx.attachments` service is mounted; execution additionally refuses on a route whose exact model does not declare image input, so a text route's durable history stays free of image blocks.

### The tools

| Tool | Arguments | Behavior |
|---|---|---|
| `read` | `file_path`, `offset?`, `limit?` | Line-numbered UTF-8 content with a pagination footer; `offset` is 1-based and `limit` defaults to and caps at the configured `readLimit` |
| `notebook_read` | `file_path`, `offset?`, `limit?` | Bounded historical cell source and text/error outputs; zero-based `offset`, default/maximum cells from `readLimit`; never executes cells |
| `read_image` | `file_path` | Reads and persists a PNG/JPEG/WebP/GIF source; an extension-less path (normalized attachment object paths included) is identified from its file signature; normalization can downscale it before the next model request, so the model need not create a thumbnail first |
| `write` | `file_path`, `content` | Creates or fully replaces a file; with the policy plugin, overwriting requires a prior `read` at the unchanged version, creating does not |
| `edit` | `file_path`, `old_string`, `new_string`, `replace_all?` | Literal replacement requiring a unique match unless `replace_all` is true; with the policy plugin, requires a prior `read` and an unchanged file |

`notebook_read` returns each cell's index, optional ID, type, source, and stored code execution count, plus stdout/stderr, plain-text results, and error text. Stored outputs may be stale; reading never executes cells. Rich data is represented only by MIME type and encoded byte count; notebook metadata and base64 are not returned. Source and aggregate output text each use `readMaxLineLength`; `readMaxBytes` includes canonical JSON, rendered content, metadata, and wrappers. Oversized content is truncated with flags and a cell continuation offset; a budget too small for a minimal cell fails with `FS_TOO_LARGE`. The complete file must fit `readStreamMinSize`, even when provider size is unknown. Strict v4 JSON, cell identities, UTF-8, and code output fields are validated before a successful observation; a version change during reading fails stale. A successful bounded page can authorize `notebook_edit` at that version.

`notebook_edit` takes `file_path`, `edit_mode` (`insert`, `replace`, `delete`), and exactly one of `cell_id` or zero-based `cell_index`. Insert before an existing cell or append at the cell count. Insert requires `cell_type` (`code` or `markdown`) and `new_source`. Replace takes `new_source` and defaults to the existing type. Delete takes only the path, mode, and selector. The result identifies the affected cell and its index at the time of the edit.

Notebook cells retain their IDs and metadata on replacement. Replacing code clears `outputs` and sets `execution_count` to `null`. Markdown replacements retain attachments. Changing the type removes fields specific to the old type. Other cells, their outputs, and notebook metadata retain their JSON values. New v4.5+ cells receive unique IDs. Older v4 notebooks keep their version and can use positions without IDs. The tool never executes cells.

Field names are snake_case to match Claude Code and existing harness tool schemas. The `write` and `edit` path descriptions ask the model to emit `file_path` before the content or replacement strings; this guides streaming presentation but does not enforce JSON member order. Successes return compact envelopes — a read window, an image reference, or a `Created file`/`Updated file` confirmation — and `write`/`edit` derive replayable diff-card metadata for UI presentation.

The lines returned by `read` own their text. Keeping a page in Session history lets the original file contents or decoded stream chunks be collected.

### Configuration

All keys are optional. The `read`, `readImage`, `write`, and `edit` switches default to `true`; set a switch to `false` to omit that tool and its guidance. All four may be disabled. Enabling `readImage` still requires an attachment store and an image-capable model. Read caps remain validated when `read` is disabled.

| Key | Default | Meaning |
|---|---|---|
| `read` | `true` | Register `read`, its guidance, and `notebook_read` |
| `readImage` | `true` | Register `read_image` while an attachment store is mounted |
| `write` | `true` | Register `write` and its guidance |
| `edit` | `true` | Enable the selected text editor, its guidance, and `notebook_edit` |
| `editTool` | `edit` | Choose exactly one text editor: `edit` or `apply_patch` |
| `readLimit` | `2000` | Default and maximum lines for `read`, or cells for `notebook_read` |
| `readMaxLineLength` | `2000` | Characters kept per text line, or per notebook source and aggregate output text |
| `readMaxBytes` | `51200` | Selected text-line byte cap, or complete notebook canonical/rendered/metadata result cap |
| `readStreamMinSize` | `10485760` | Text streaming threshold; inclusive notebook acquisition byte cap |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-fs) is the exhaustive source for every accepted field and its JSDoc.

With `fs-observation-policy` mounted and `read` disabled, `write` can still create files, and successful writes or edits record the versions needed for later mutations in that session. Existing unobserved files remain protected; disabling `read` does not relax the policy. Another filesystem reader must emit `fs/observed` for an existing file to become observed.

### Policy and sandbox behavior

Path authorization for `read`, `notebook_read`, and `read_image` belongs entirely to `ctx.fs`; explicit denial of `read` also denies `notebook_read`. Media-type declarations and file signatures only decide whether `read_image` accepts the bytes returned by that backend.

With the policy plugin mounted, `write`, `edit`, and `notebook_edit` obtain their guard from the `fs/*` intent slots, so an unread target or a stale observation fails with `FS_NOT_OBSERVED` or `FS_STALE_VERSION` and a recovery instruction. Under a confining backend (`fs-sandbox`), all three additionally advertise `sandbox_permissions` and `justification`; a denied mutation returns the `[sandbox: file access denied under <mode> mode]` marker with the same-turn escalation hint, and an approved retry may stamp a strictly wider mode for that one call. The justification asks the model to use the language of the current user request.

### Codex patch editing

Set `editTool: apply_patch` to replace literal `edit` with `apply_patch`. The default remains `edit`; existing Agents do not automatically receive two editors. `edit: false` disables both, while `notebook_edit` still follows the `edit` switch. A scope that explicitly denies `edit` or `write` also denies patch execution.

Wrap patches in `*** Begin Patch` / `*** End Patch`; use `Add File`, `Update File`, `Delete File`, or `Move to` after an update. [fs-patch](../fs-patch/README.md) defines syntax and LF matching. Relative paths use the call-time Session directory; existing files still require observations, and internal preflight reads do not authorize mutations. Deletion uses `fs/edit-intent`; additions and move destinations use `fs/write-intent`. Each committed effect publishes its observation afterward.

The entire patch is simulated first for syntax, versions, missing files, and hunk matches; preflight rejection changes no files. Commits run in patch order, stop on the first failure, and are not rolled back. The returned value distinguishes `completed`, `failed`, `unknown`, and `skipped` operations with codes, patch/hunk lines, and known file changes. `meta.stopped` and the stopped summary never describe partial writes as whole-patch success. A first-operation failure without effects remains a structured tool error. Unknown outcomes require rereading affected files before deciding whether to retry.

The local provider retains dominant line endings and UTF-8 BOMs. A move publishes the destination before removing the source; source-removal failures explicitly report the destination written and source retained. Delete or move source spellings that are symbolic links are refused, rather than deleting their resolved target as though it were the link. Sandboxing is enforced by each provider operation; both move endpoints are checked before writing, independently of tool-schema omission.

### Failures and recovery

When `write` receives `path` in place of `file_path`, it returns `INVALID_ARGS` before creating or modifying the file. Retry with `write({ file_path: path, content })`.

Failures are normalized as `Error: <message>` with a structured code preserved for callers. Stable messages include `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file`, and the image-route refusal `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`. `FS_NOT_OBSERVED` is normalized to `cannot modify "<path>": file has not been read — read the file, then retry`, independent of whether the policy or provider rejected the operation; `FS_STALE_VERSION` retains the provider's reason and appends `— re-read the file, then retry`. After the reread confirms absence, `edit` reports `FS_NOT_FOUND` instead of repeating a stale remedy, while `write` uses guarded creation.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the tool suite and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design concept

The tools are the executor; policy is an event gate. The tools inject no policy service and inspect no cache — each mutation asks the single intent slot for its guard through `ctx.waterfall`, and each operation emits `fs/observed` only after it succeeded. `notebook_edit` checks the observed version before parsing the JSON, then submits a version-guarded edit. Its internal read does not establish a session observation.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config`, tool composition, `read_image` attachments gate |
| [`src/read.ts`](src/read.ts) | `read` executor: one stat, streaming decision, window build, observation |
| [`src/read-image.ts`](src/read-image.ts) | `read_image` executor: route and media-type gates, bounded bytes, attachment save |
| [`src/write.ts`](src/write.ts) | `write` executor: intent waterfall, atomic write, observation |
| [`src/edit.ts`](src/edit.ts) | `edit` executor: intent waterfall, literal edit, observation |
| [`src/notebook-read.ts`](src/notebook-read.ts), [`src/notebook-read-output.ts`](src/notebook-read-output.ts) | Bounded cell reads, stored-output validation, version checks, rendering and complete-result cap |
| [`src/notebook-edit.ts`](src/notebook-edit.ts), [`src/notebook.ts`](src/notebook.ts) | Notebook tool registration, guarded mutation, and edits at JSON source positions |
| [`src/read-render.ts`](src/read-render.ts) | Cordis-free windowing and envelope formatting |
| [`src/sandbox.ts`](src/sandbox.ts) | Per-session policy resolution and sandbox denial messages for file mutations |
| [`src/error.ts`](src/error.ts) | Stable model-facing diagnostics for guarded-mutation failures |
| [`src/mutation-result.ts`](src/mutation-result.ts) | Successful mutation observation and canonical result paths |

### Per-tool flow

Each tool resolves the path against the calling session’s cwd. `read` and `read_image` use one `stat` for type and size. `write` and `edit` receive a guard from the intent slot. `notebook_edit` also checks the version from its internal read at publication, including when the observation plugin is absent.

### Observation and concurrency

`fs/observed` fires after the operation succeeded via a plain `ctx.emit`; a listener is contractually a synchronous, side-effect-only recorder, so async or fallible observation does not belong on this event. `read` and `notebook_read` opt into concurrent scheduling because its only mutation is the synchronous version recorder; recorder races fail closed when a later mutation rechecks the version under its target lock. Mutation tools remain exclusive. `notebook_read` additionally compares provider versions before and after acquisition, parsing, and output budgeting; only an unchanged successful result emits its observation.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the tools to the contract, backends, and policy they compose with.

- [Filesystem subsystem](../../../docs/subsystems/filesystem.md) — exhaustive provider contract, policy events, and error taxonomy.
- [dsh-fs](../fs/README.md) — the `ctx.fs` contract these tools consume.
- [fs-local](../fs-local/README.md) — the host-filesystem backend these tools run against.
- [fs-sandbox](../fs-sandbox/README.md) — the sandbox-enforcing backend that adds the escalation fields.
- [fs-observation-policy](../fs-observation-policy/README.md) — the policy plugin that guards mutations through the `fs/*` events.
- [Generated tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-fs) — the exhaustive schemas this package registers.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt

#### What the model sees

At assembly time, each guidance section checks `ctx.tools.get(name, scope)` and renders only while its tool is visible to that agent. The write paragraph recommends edit only while edit is visible. The text below is unchanged when all three tools are available; restrictions, their removal, and tool registration changes take effect on the next assembly. The same check works for direct agent restrictions and historical subagent filters restored from descriptors, including PTC capabilities behind `run_code`. The read-before-mutation sentences in write/edit describe the observation policy, not a requirement to invoke the tool named `read`. They remain when `read` is hidden: the policy still guards mutations, and another observing operation, such as `str_replace_editor` with `command: view`, can establish the same file observation. Tool visibility does not disable that precondition.

##### Read guidance

```markdown
Use the read tool — not shell commands like cat — to inspect text files. Use offset and limit to continue reading large files.
```

##### Write guidance

```markdown
Read an existing file before overwriting it with write (the default fs-observation-policy requires it) and prefer edit for targeted changes.
```

##### Edit guidance

```markdown
Read a file before editing it (the default fs-observation-policy requires it), unless you just created or edited it in this session.
```

#### Token effect

Guidance cost follows the visible tools and their applicable cross-tool recommendations.

#### KV Cache effect

Prefix-stable while the visible tool set, plugin scope, and guidance text are unchanged. Restrictions or plugin lifecycle changes may invalidate reuse from the first changed section.

### Tool schemas

#### What the model sees

The model sees the generated [file, image, and notebook tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-fs), with snake_case arguments. The image tool appears only while a durable attachment store is mounted; its schema is route-independent, and the strict gate refuses at execution. Scoped tool restrictions can remove any definition for one agent.

#### Token effect

Fixed schema cost on every request in that tool view.

When patch editing is selected, its guidance replaces the literal-edit section and the `input` schema replaces the literal-edit schema. Success renders `Success. Updated the following files:` with A/M/D paths; stopped commits render `Patch stopped after <completed> of <total> operations.` followed by completed, failed, unknown, and skipped operations. Canonical values retain known file changes for native and PTC callers, while model text remains a compact summary. Switching editors changes the request prefix from the first affected guidance/schema token; committed results append to retained history.


#### KV Cache effect

Prefix-stable while the visible tool definitions and order are unchanged. Registration lifecycle or scoped restrictions may invalidate reuse from the first changed schema token.

### Read result

#### What the model sees

A successful read is exactly `<path><resolvedPath></path>`, newline, `<type>file</type>`, newline, `<content>`, numbered lines as `<lineNumber>: <text>`, a blank line, one footer, and `</content>`. The footer is exactly `(Output capped. Showing lines <start>-<end>. Use offset=<next> to continue.)`, `(Showing lines <start>-<end> of <total>. Use offset=<next> to continue.)`, or `(End of file - total <total> lines)`. A long line ends exactly `... (line truncated to <max> chars)`. A missing read still returns `FS_NOT_FOUND`, but it records confirmed absence for the calling session; after an externally deleted file is re-read, a retried `write` can safely recreate it through the provider's no-replace guard.

#### Token effect

Read output is capped by `readLimit`, `readMaxLineLength`, and `readMaxBytes`; the retained call and result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Image read result

#### What the model sees

A successful `read_image` returns `<path><resolvedPath></path>`, `<type>image</type>`, and a `<content>` envelope naming the media type, normalized dimensions, and byte size, followed by the image itself as a native image block. The result is logged with its durable reference before the next model request.

#### Token effect

The image is billed on every later request until compaction. Each call is independently bounded by the attachment store's `maxImageBytes`/`maxImagePixels`/`maxImageDimension`; repeated successful calls accumulate history, and content addressing deduplicates only the stored bytes, not the per-request token cost.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Notebook read result

#### What the model sees

`notebook_read` returns the path, a zero-based cell window, cell identities, source, stored execution counts, and historical outputs. It states `Historical notebook contents; cells were not executed. Stored outputs may be stale.` Truncation markers distinguish shortened source/output text or omitted outputs; `Continue with offset=<next>.` identifies the next cell. The same bounded window is retained as replayable result metadata. Rich media is described without image blocks or encoded data.

#### Token effect

`readLimit`, `readMaxLineLength`, and the complete-result `readMaxBytes` bound each success. Stored history is resent until compaction; `readStreamMinSize` separately bounds acquired notebook bytes.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix.

### Write and edit results

#### What the model sees

Write returns the exact five-line envelope `<path><resolvedPath></path>`, `<type>file</type>`, `<content>`, `Created file` or `Updated file`, then `</content>`. Edit returns exactly `The file <resolvedPath> has been updated successfully.` or, for `replace_all`, `The file <resolvedPath> has been updated. All occurrences were successfully replaced.` The full write or replacement text remains in the assistant tool-call arguments.

#### Token effect

Success text is small, but large mutation arguments and any result are resent until compaction.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Tool errors

#### What the model sees

Failures are normalized as `Error: <message>`. This package's stable validation and read messages are `file_path must be a non-empty string`, `limit must be less than or equal to <max>`, `old_string must be a non-empty string`, `old_string and new_string must differ`, `cannot read "<path>": not found`, `cannot read "<path>": not a regular file`, `offset <offset> is out of range for "<path>" (<total> lines)`, `cannot read "<path>": the <ext> extension does not declare a supported image format; read_image accepts PNG/JPEG/WebP/GIF files, including extension-less files in those formats`, `cannot read "<path>": the file content is not a supported image format; read_image accepts PNG/JPEG/WebP/GIF`, `cannot read "<path>": the bytes do not decode as a supported PNG/JPEG/WebP/GIF image; the file may be truncated or corrupt`, `cannot read "<path>" as an image: model "<model>" does not declare image input; switch to an image-capable model to read images`, and the mismatch repair `cannot read "<path>": the <ext> extension declares <type>, but the bytes use a different image format; rename the file to match its actual format if it is PNG/JPEG/WebP/GIF, or convert it to one of those formats` (an extension-less mismatch reports `cannot read "<path>": the file signature claims <type>, but the bytes decode as a different image format; the file may be corrupt`). A failed 16-bit conversion reports `cannot read "<path>": the 16-bit PNG could not be converted to the normalized 8-bit sRGB form; convert it to an 8-bit PNG/JPEG/WebP and retry`. Provider and policy templates are quoted in their package READMEs. The model-facing error wrapper normalizes every `FS_NOT_OBSERVED` source to `cannot modify "<path>": file has not been read — read the file, then retry`; `FS_STALE_VERSION` keeps the provider's reason and adds `— re-read the file, then retry`. Both retain the structured error code and original cause. After that reread confirms absence, `edit` reports `FS_NOT_FOUND` instead of repea... (line truncated to 2000 chars)

#### Token effect

Only a failing call adds these retained tokens.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the tool suite is a poor fit or needs special operational care. They are current package constraints, not a general filesystem comparison or a task backlog.

- **No model-facing directory listing ships** — `ctx.fs.listDir` serves provider code such as skill discovery, while the sibling `dsh-tool-fs-search` package supplies ripgrep-backed `glob` and `grep` rather than extending the filesystem seam.
- **`read` handles UTF-8 text files only** — images use the separate `read_image` tool; PDF, audio, and video remain deferred. A directory target is `FS_NOT_REGULAR_FILE`.
- **Extension-declared media type** — an extension selects the declared type and the attachment store's magic-byte validation stays authoritative; a correctly formatted image under a wrong extension is refused with the rename remedy rather than sniffed. Only a path with no extension is identified from its file signature.
- **Object paths re-enter source admission** — `read_image` on a normalized attachment object re-admits its bytes as a new source, so a deployment whose `maxImageBytes`/`maxMessageImageBytes` sit below the normalized-image byte budget can refuse an object path that `ctx.attachments.readImage` still serves; shipped defaults keep the normalized budget (4 MiB) far under the source caps (20 MiB).
- **Inline image preview rides the UI composition** — the tool-result card renders the image through the browser's `tool.call.images` slot, which the attachment presentation plugin fills; a UI without that plugin shows the result's envelope text instead.
- **No attachment-region tool** — an agent may crop an image through another available tool when it has a filesystem path; a pasted or dragged image without a path cannot be re-read at higher resolution.
- **Historical notebook contents only** — `notebook_read` neither executes cells nor verifies that outputs match source. It requires the whole v4 JSON file within the acquisition cap; output cell pagination cannot read a larger file. Embedded images and rich formats are summaries, not native attachments. Truncated text within one cell has no character-offset continuation.
- **No timeout surface** — `read`/`write`/`edit` take no timeout argument and declare no timeout budget; cancellation rides `exec.signal` only ([provider rationale](../README.md)).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
