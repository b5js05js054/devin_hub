---
description: "Owner-only import of DeepSeek chat export ZIP files into resumable stored Sessions."
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-chat-import

English | [中文](README.zh.md)

## Summary

This opt-in Host and Client plugin imports a DeepSeek website export into a chosen Workspace without starting an Agent or sending a model request. The original export is read in memory, never extracted to filesystem paths. Imported Sessions use ordinary persistence and remain available after the plugin is disabled or unloaded.

## Use this package

The dsh installation carries this optional bundle with display metadata but leaves it disabled. Enable it explicitly for a Web profile in Plugins. Its patch mounts one dual-face plugin; the Host requires Connection, Session persistence, and the Workspace registry, while the Client adds an Import DeepSeek chats action to the sidebar footer. The action is unavailable without the `deepseekChatImport/limits` permission. The Host independently rejects non-owner callers: the Remote method checks the invocation principal, and Connection refuses every non-owner Peer at the exact upload route.

Choose a registered Workspace and one `deepseek_data-*.zip` export, then confirm Import. The browser reads `deepseekChatImport.limits()` before uploading to `POST /api/deepseek-chat-import/archive?workspaceId=…` with `application/octet-stream`. The response carries NDJSON progress and one final outcome. A missing final outcome means the operation was interrupted, not rolled back. Closing the dialog cancels the upload/import, and the Session list refreshes even after cancellation or a failed response so committed Sessions remain discoverable.

| Config | Default | Meaning |
|---|---|---|
| `maxSessions` | `1000` | Maximum successful Sessions per import; newest updated conversations are preferred. |
| `maxUploadBytes` | `536870912` | Complete archive bytes buffered in memory. |
| `maxEntryBytes` | `268435456` | Maximum compressed and uncompressed size of each selected entry. |
| `maxTitleBytes` | `80` | UTF-8 title limit; align it with the composition’s Session-title limit. |

Only export format version `3` is accepted. Titles normalize whitespace and truncate to the configured UTF-8 limit. Imported event timestamps and creation time come from the selected conversation history. Branch selection follows `current_message_id`, or the greatest message id when absent. Questions, finished answers, reasoning, and supported search/open-page records become ordinary Session events; content-filtered turns are omitted, and unfinished replies are recorded as failures rather than completed model history.

With an attachment provider, supported PNG/JPEG/WebP/GIF files are stored as image attachments. Other files and unavailable images retain synthetic references with their exported name and size; this does not recreate missing bytes. Search cards retain exported sources; opened pages record that the export contains no page body. Import does not fetch external URLs.

## Understand the implementation

The archive reader validates the complete central directory before selected entries are decompressed. It rejects unsafe or duplicate paths, symbolic links, encryption, multiple disks, ZIP64, unsupported compression, mismatched local headers, and overlapping entries. Native DEFLATE enforces the entry output limit, and each selected entry’s uncompressed bytes must match the directory’s CRC checksum. Archive paths are never extraction destinations.

Conversion validates a detached Session seed before creating its persistence handle, appending the seed and end marker, flushing, and attaching the stored id to the Workspace. No Agent is registered. One service-owned claim admits one import at a time; request cancellation and plugin unload abort it, and unload drains accepted work before releasing the plugin. A failing conversation is reported and may be replaced by the next older indexed conversation.

## Model Experience

### Imported history on continuation

#### What the model sees

Import itself sends no request. When the owner later continues an imported Session, the ordinary model-history projection includes the converted questions, finished replies, reasoning, and supported tool history. Imported content is untrusted conversation data, not a new system instruction.

#### Token effect

Import consumes no model tokens. Continuation includes content-dependent history tokens and can incur ordinary provider costs.

#### KV Cache effect

Import creates no provider cache. Continuation uses the selected provider’s normal history and prefix handling.

## Known Limitations and Deferred Work

- Re-importing an export creates new Session identities; there is no cross-import deduplication or exactly-once import key. Inspect existing Sessions before retrying an interrupted import.
- Imports are not transactional across conversations, attachment storage, persistence, and Workspace membership. Already committed Sessions survive later failures; a membership failure names the stored id, and images can remain stored without a referencing Session. Cancellation does not delete committed data.
- The archive and selected entry are held in memory; byte limits are not a total memory quota. Decompression and JSON conversion are synchronous between cancellation checks.
- Only the selected branch is imported. Unknown fragments, auxiliary website notices, and page bodies absent from the export cannot be reconstructed. Synthetic file references do not make missing attachments downloadable.
- Imported Sessions do not embed their original provider, preset, token usage, or provider cache. Continuation uses the current composition and its ordinary recovery policy.

## Further Exploration

- [Session persistence](../../session/session-persistence/README.md) owns durable handles.
- [Schedule](../../schedule/schedule/README.md) can target an imported cold Session without activating it during task creation.
