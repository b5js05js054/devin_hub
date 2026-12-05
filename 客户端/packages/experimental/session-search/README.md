---
description: "Give Agents tools to search and read earlier sessions from the current workspace."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-session-search

English | [中文](README.zh.md)

## Summary

Give every Agent five experimental read-only global tools to search earlier sessions. The content index opens on the first search and is shared by all Agents. The bundle ships switched off in Web and Desktop. Select it in Plugins to enable it.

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

In Web or Desktop, open Plugins and enable **Session search** in Official. Switch it off to remove its profile layer.

Enabling or disabling the bundle registers or removes its global tools in the running Host, so every Agent sees the change on its next request, in every preset including minimal.

To search messages, open a Session, choose **Search sessions**, and enter a word or phrase. Use the role and UTC date filters to narrow matches. Open a result to read the current message at its recorded position. Use **Rebuild message index** after losing index data. The **Session usage** report also works with indexing switched off.

A base profile with this package installed can run the [CLI overlay](cli.patch.yml). Use the installed overlay path, your own session IDs, and the message number from a search result. Use `--json` for machine-readable results or `--lang zh` for Chinese output.

```sh
dsh --profile insights --patch ./cli.patch.yml usage session-17 --group model
dsh --profile insights --patch ./cli.patch.yml search session-17 "meeting notes" --role user
dsh --profile insights --patch ./cli.patch.yml read session-17 session-42 9
dsh --profile insights --patch ./cli.patch.yml rebuild session-17
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

[`cordis.patch.yml`](cordis.patch.yml) inserts the Host group `optional-session-search`, which registers the tools in the global tool layer. Later profile patches can override its rows by id. The [profile composer](../../boot/app-boot/README.md) owns patch ordering and errors.

The tools use a lazy, in-memory semantic index. Sidebar and CLI message searches share a separate database in the selected profile at `profiles/<profile>/message-search.sqlite`. It opens at first use and stores current, locally authored user messages and visible assistant text. The base profile opens no search database.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

[Capability implementation](../tool-session-query/README.md)

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the [capability implementation](../tool-session-query/README.md), which owns model context and results.

#### KV Cache effect

The layer adds no request content directly; the capability implementation owns cache effects from tools, prompts, and results. Toggling the bundle changes the tool list of live Sessions, which invalidates their cached request prefix once.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Disabling the bundle closes the database. The last derived index stays on disk for the next opt-in. Account for this file when removing a profile or clearing local conversation data.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer context — click to expand</summary>

None.

</details>
