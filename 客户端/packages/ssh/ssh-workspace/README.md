---
description: "Operate one configured POSIX SSH workspace from a local terminal."
kind: "package"
---

# @deepseek-ai/dsh-ssh-workspace

English | [中文](README.zh.md)

The dedicated dsh profile runs a local operator console. Each configured row names an authorized OpenSSH alias, directory, pinned helper and language server. Select a row with `connect ID`. The prompt identifies the alias, verified remote directory and connection generation. [Setup and example](../../../examples/ssh-workspace/README.md)

## Operations

| Command | Effect |
|---|---|
| `list`, `connect ID`, `disconnect` | List configured rows, open one connection, or revoke the current generation. |
| `ls [DIR]`, `read FILE`, `save` | List entries or open a bounded UTF-8 file. Save accepts a JSON string and replaces only the opened version of the same file. |
| `terminal` | Attach local TTY input and output to a remote PTY in the verified directory. Ctrl+] closes the attachment and its terminal. |
| `symbols FILE` | Read a document outline from the configured stdio language server running in this directory. |
| `preview FILE.html` | Open a static, single-document HTML preview on a private loopback URL. Refresh reads current workspace bytes. |
| `preview` | Read the home page of the workspace's configured IPv4-loopback HTTP service. The operator starts this service. The SSH subprocess provider runs curl in the canonical directory. |

Keep the [example profile](../../../examples/ssh-workspace/cordis.patch.yml) separate from model/tool profiles. Its workspace list stays offline until selection. Remote files, terminals, languages and previews share the same private provider tree. Losing the helper revokes the tree and the preview URL. Reconnect explicitly, reopen files and check their current content before retrying a write whose outcome is unknown.

## Model Experience

None, as this human-operated profile keeps workspace commands and their output in the local terminal.

#### KV Cache effect

The profile generates no model requests.

## Known Limitations and Deferred Work

- The SSH provider requires Linux or macOS on both ends, OpenSSH multiplexing, an installed and digest-pinned helper, strict host-key verification and noninteractive authentication. The selected remote account controls terminal and language-server permissions. Windows can run the offline target list and the portable fixture tests. [SSH prerequisites](../ssh/README.md#deployment-prerequisites)

- The preview renders document text, HTML structure and inline styles. It omits scripts, navigation, subresources, HMR and WebSockets. The optional HTTP preview uses an installed curl, a declared port and a GET of the remote loopback root, with a timeout and a byte limit. It refuses redirects. The capability URL is valid until replaced or disconnected. A browser may continue displaying bytes it already received.
