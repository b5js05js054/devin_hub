---
description: "Review and search project notes in local Web Settings."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-project-memory

English | [中文](README.zh.md)

## Summary

The local owner saves project notes by proposing text with a source and approving each version. This optional bundle adds Project memory to Settings when enabled in the profile.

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

Open **Settings → Project memory** and select a registered project. Enter a note and its source, choose **Propose memory**, then review the displayed version. **Approve this version** makes it searchable. **Correct** opens a replacement proposal with an editable citation. The previous approval remains searchable until the reviewer approves the correction. Expand **Version history** to read earlier text and sources. **Delete** requires confirmation and removes every version from local memory storage. Disabling the bundle closes its interface and preserves stored notes.

<a id="understand-the-implementation"></a>
## Understand the implementation

The [bundle patch](cordis.patch.yml) mounts one experimental package. Its six generated Remote methods require an owner invocation and a registered Workspace ID. Each edit checks the project and the revision the reviewer saw. The storage domain writes notes to the configured local backend. The admission policy checks both text and source before writing. Common credential labels, credential strings, private-key headers, email addresses and URL user information trigger field-specific rejection. Inspect free text for other personal details before proposing it.

Search folds case and Unicode compatibility forms. Every query term must occur in the latest approved text or source. The [fixed corpus](tests/retrieval.host.spec.ts) has four labelled English and Chinese notes and five queries with four relevant results. Literal substring search returns two of four relevant results. The shipped matcher returns all four. Both return zero false positives. The same test exercises pending, foreign and deleted notes. These figures describe this corpus.

<a id="further-exploration"></a>
## Further Exploration

- [Storage domains](../../storage/storage-domain/README.md)
- [Workspace registry](../../workspace/workspace/README.md)

<a id="model-experience"></a>
## Model Experience

None, as notes are reviewed and stored in local Settings and never enter a model request.

#### KV Cache effect

None. Review and search use local storage and leave model input untouched.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Search matches written terms. Synonyms and unsegmented multiword queries can miss relevant text.
- The sensitive-field check recognizes known formats and cannot identify every private fact. Secure the local storage directory and its backups with the same access controls as the Host profile.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details</summary>

The [Web acceptance scenario](../../../apps/web/tests/project-memory/review.e2e.ts) installs the optional bundle in a temporary profile and drives both Settings languages through Chromium.

</details>
