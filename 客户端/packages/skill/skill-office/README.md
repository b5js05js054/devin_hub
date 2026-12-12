---
description: "Unified Office instructions with compatible authoring and CLI skill names."
kind: "package-reference"
---

# @deepseek-ai/dsh-skill-office

English | [中文](README.zh.md)

## Summary

`office` is the primary workflow for creating, reading, editing, and validating Word, PowerPoint, and Excel files, rendering documents or PDFs, converting formats, and refreshing formula caches. When [document tools](../../document/tool-document/README.md) are mounted, a successful skill load enables their three calls on the next model step.

## Use this package

Mount this provider beside the skill registry and `dsh-tool-skill`; mount the document tools and [Office kit](../../document/office-kit/README.md) for shared rendering, conversion, and recalculation. The provider registers instructions only. The ordinary skill loader records loaded content; PTC programs must print or return the skill result to expose it to the model.

| Field | Default | Meaning |
|---|---|---|
| `assetRoot` | Packaged `assets/` | Absolute directory containing skill folders. |
| `legacySkills` | `false` | Expose only `office`. Set `true` to enable six legacy model/user skill names. |
| `node` | Host Node.js | Standalone Node executable for legacy CLI workflows; packaged carriers supply it. |
| `cli` | Installed Kit CLI | Absolute legacy CLI entry; `false` explicitly disables legacy CLI instructions. |

Setting `legacySkills: true` retains `office-docx`, `office-pptx`, `office-xlsx`, `office-render`, `office-recalculate`, and `office-export-pdf`. Their existing files, instructions, resource paths, direct invocations, and configured CLI execution remain available. Disabling legacy names affects discovery and loading, not the files shipped in the package. The unified entry uses document tools; the old operation entries retain their explicit CLI workflow for deployments using that API.

Invalid selected assets reject registration before any candidate is published. Setting `legacySkills: false` requires only the `office` asset. CLI paths are resolved and validated only when a legacy operation skill loads; loading `office` never requires a standalone Node executable or CLI. The shell continues to own approvals, sandboxing, and output management for legacy CLI commands. Resources and executors must refer to the same host.

## Model Experience

### Skill catalog and loaded instructions

#### What the model sees

Only skill summaries enter the initial catalog. Full content is loaded on demand and retained through the existing Session history. The unified entry supplies authoring cautions, original-file preservation, and next-step document-tool guidance. The default catalog contains only `office`; explicit legacy compatibility preserves seven summaries. No new request, tool, or file is created by loading this provider.

#### Token effect

The default catalog retains one summary; `legacySkills: true` retains seven for compatibility. Loaded bodies add only the selected instructions; no independent model request is made.

#### KV Cache effect

Loaded skill results append to history. Document-tool activation and request reconciliation belong to the document-tool package, not this provider.

## Known Limitations and Deferred Work

- Legacy invocations require explicit `legacySkills: true`; their published assets and CLI workflows remain available.
- Keeping loaded instructions does not guarantee PTC tool activation survives resume; load `office` again when its calls are missing.
- Authoring libraries do not render pages or calculate formulas. Rendering fidelity and formula caches require the configured document service or the explicit legacy CLI workflow.
- The provider does not install Python libraries, LibreOffice Kit engines, or replacement renderers, and does not verify generated documents itself.
