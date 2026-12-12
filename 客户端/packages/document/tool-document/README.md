---
description: "Skill-activated document rendering, conversion, and recalculation tools."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-document

English | [中文](README.zh.md)

## Summary

An Office skill load enables `document_render`, `document_convert`, and `document_recalculate` for the calling Agent from its following model step. Rendering returns page, slide, or worksheet images directly through the attachment store. Conversion and recalculation return temporary files for the model to copy with the shell, never overwrite inputs, and never write workspace files.

## Use this package

Mount this plugin with the tool runtime, filesystem, working-directory service, Agent registry, [Office skill](../../skill/skill-office/README.md), and [Office kit](../office-kit/README.md). The service is read at execution time; its absence returns `OFFICE_UNAVAILABLE` without reading a file. An attachment store and an image-capable model route are additionally required for rendering. Existing tool and filesystem permission policies remain authoritative.

| Setting | Default | Meaning |
|---|---|---|
| `activationSkills` | `office` and six legacy Office names | Successful model, PTC, or user-explicit skill invocation enables all three tools. |
| `maxImages` | `20` | Maximum returned images, including worksheet fragments. |
| `maxImagePixels` / `maxImageDimension` | `8388608` / `8192` | Per-image pixel and width/height limits. |
| `maxImageBytes` | `32 MiB` | Complete returned PNG byte limit. |

Inputs resolve against the Agent working directory. Every call reads one authorized source byte and rechecks its version before cache lookup; deferred reads recheck before and after reading. Denied source reads cannot reuse an earlier cached result. Rendering uses the lower of plugin and attachment limits and rejects oversized selections rather than truncating them. The current request header, or Agent options before its first request, selects the model route; unknown or non-image modalities reject before rendering.

Word converts to PDF, DOCX, ODT, or TXT; Excel to PDF, XLSX, ODS, or CSV; PowerPoint to PDF, PPTX, or ODP. CSV accepts an exact worksheet name, required by the engine for multi-sheet workbooks. Recalculation accepts XLS, XLSX, or ODS and returns XLSX or ODS with refreshed formula caches, without validating business logic. PDF is render-only. Poppler is accepted only for PDF; explicit renderer selection never falls back. Unknown keys and misplaced selection arguments return `INVALID_ARGS`.

Converted outputs belong to the live runtime root Session, so a child Agent ending does not delete its output while its parent remains active. Retention expiry, byte eviction, root disposal, or provider disposal can delete the file; copy it to its destination promptly. A remote filesystem that cannot read Host outputs is rejected. The tools create no automatic deliverable registration: the copied final file uses the existing delivery mechanism.

## Activation and presentation

Activation is scoped to one Agent and checked by the registered tool availability predicate, preserving inherited allow/deny restrictions. Failed skill loads do not activate tools. Native request headers restore activation on resume or fork; PTC headers contain only `run_code`, so PTC resumes must load an Office skill again. A direct user invocation occurs after that step captures its tools and therefore enables them on the following step. Plugin disposal removes its registrations.

Host presenters use pure generic cards with input locations. Durable metadata contains the canonical input path and, for file results, the temporary output path. Web clients use their existing generic tool presentation; this package adds no Client renderer or generated UI registry.

## Model Experience

### Activated document operations

#### What the model sees

Before activation no document schemas are offered. After activation three schemas are included; PTC exposes the same calls as typed bindings. Rendering adds a summary, a location label per image, and durable image references. File results name the temporary path and instruct the model to copy it. Classified service failures retain their cause and map to stable `OFFICE_*` codes with a safe next action.

#### Token effect

No document definitions are offered before activation; afterward three definitions or PTC bindings are included. Results append bounded image batches or short file summaries; image pricing belongs to the model route.

#### KV Cache effect

Native activation changes tool declarations through existing request reconciliation. PTC activation changes the generated bindings section. Existing route capabilities decide whether to retain the request prefix or start a new request series; results append to logged history.

## Known Limitations and Deferred Work

- A shell copy is required to deliver converted files; remote execution worlds cannot read Host temporary paths.
- Rendering returns images for inspection, not PNG files. The generic Web tool row does not add a dedicated page gallery.
- LibreOffice parsing runs with Host permissions and Poppler through the existing subprocess provider, outside the shell sandbox; filesystem read authorization still applies.
- PTC activation is process-local and is lost on resume unless the Office skill is loaded again.
- Fidelity, installed fonts, pagination, and workbook feature preservation follow LibreOffice Kit, not Microsoft Office.
