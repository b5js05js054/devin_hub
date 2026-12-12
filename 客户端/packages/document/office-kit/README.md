---
description: "Shared Host document rendering, conversion, recalculation, and temporary outputs."
kind: "package-reference"
---

# @deepseek-ai/dsh-office-kit

English | [中文](README.zh.md)

## Summary

One Host service owns document-to-PDF previews, page or worksheet PNG rendering, format conversion, and workbook recalculation. Conversion and image operations share bounded admission, source reservations, reusable LibreOffice Kit converters, and content caching. PDF images can use Poppler through the subprocess provider.

## Use this package

Mount `@deepseek-ai/dsh-office-kit` beside [document tools](../tool-document/README.md). Keep [office-to-pdf](../office-to-pdf/README.md) for existing preview Remote callers: when both services are mounted, that adapter delegates conversions here; standalone legacy deployments retain their existing converter.

Callers authorize source content before every request, including cache hits, then supply an opaque source identity, version, optional byte size, and deferred bounded read. A changed source fails with `source-changed`. `convert` returns caller-owned PDF bytes; `renderImages` returns ordered PNG bytes and page, worksheet, or range locations. `convertTo` and `recalculate` return private Host output paths, never overwrite inputs, and never write workspace files. Failures use `OfficeKitError`; cancellation rejects with its reason.

| Setting | Default | Meaning |
|---|---|---|
| `maxConcurrentConversions` | `2` | Shared active operation limit. |
| `maxInputBytes` / `maxOutputBytes` | `50 MiB` / `100 MiB` | Complete source and output limits. |
| `maxQueuedJobs` / `maxReaders` | `8` / `32` | Metadata-only queue and outstanding reader limits. |
| `maxSourceBytes` | `100 MiB` | Reserved source capacity; must cover `maxInputBytes`. |
| `maxCachedEntries` / `maxCachedBytes` | `8` / `128 MiB` | Least-recently-used output retention. |
| `outputDirectory` | `$DSH_HOME/office-kit/outputs` | Absolute private output root. |
| `outputRetentionMs` / `maxOutputStoreBytes` | `86400000` / `512 MiB` | File lifetime and total retained file bytes. |
| `timeoutMs` | `60000` | Engine execution deadline, excluding queue wait. |
| `renderers` | `{ office: [libreoffice], pdf: [poppler, libreoffice] }` | Nonempty, duplicate-free renderer order; Office excludes Poppler. |
| `poppler` | `{ pdftoppm: pdftoppm, pdfinfo: pdfinfo }` | Executables resolved by the subprocess provider. |

Font and archive settings follow the installed LibreOffice Kit `0.2.4` API. Absolute `fontDirectories` and explicit `fontFallbacks` replace Kit defaults. Requested fonts take precedence; rendering can report substituted font families.

## Native read-only documents

`openDocument` consumes caller-authorized DOCX/XLSX/PPTX bytes through the installed Kit `/editor` entry. It passes `writable: false` explicitly and rejects `writable: true` with `invalid-request`; the existing converter methods remain unchanged. Optional rendering and per-document limits overlay the provider font and archive settings; engine resolution remains anchored to that Kit installation, including unpacked native packages in Desktop. The returned document retains native selection, navigation, viewport, sheet/slide, and presentation APIs, but this preview provider does not enable editing or snapshots.

Each caller closes its document to await process exit and private-directory cleanup. Caller cancellation applies to the entire document lifetime. Provider disposal cancels pending opens and active documents, waits for late opens, and closes late results before rejecting them. Engine open failures propagate; a missing editor rejects as `unavailable` and can be retried after installation repair. This operation has no conversion queue or cache; native view owners bound their own concurrent documents.

## Ownership and cancellation

Admission happens before reading bytes. Unknown sizes reserve the input limit. Cache identity includes provider generation, extension, operation parameters, renderer, and source digest; each reader receives independent buffers. Foreground work precedes speculative background work. The final reader cancels shared work; source reservations stay held until engine and scratch cleanup settle. Provider disposal cancels readers, joins operations, disposes converters, and removes retained outputs.

Each converted file has a unique directory under its owner. Files leave at retention expiry, oldest-first byte eviction, owner Session disposal, or provider disposal. Failed deletion is logged, stays charged to the byte budget, and is retried. Startup sweeps only expired real directories with the store-generated owner and UUID names; other paths, links, and junctions remain untouched.

PDF rendering selects the first available configured backend before queue admission. Only unavailability permits selection of another backend; an operation failure does not trigger a second rendering. Explicit `renderer` never falls back. Poppler receives the PDF through stdin and emits bounded PNG streams; cancellation and timeout terminate and await the process. More selected pages than the image limit rejects rather than truncating.

## Model Experience

Indirectly, through [document tools](../tool-document/README.md), which own model-visible results. This service creates no prompts, tools, or Session events.

#### KV Cache effect

None; the service does not modify model requests.

## Known Limitations and Deferred Work

- Engine fidelity and native/WASM installation belong to LibreOffice Kit; this provider neither installs engines nor searches for system LibreOffice. Interactive preview requires the matching native Kit engine and Desktop GPU transport; Linux conversion support does not imply native preview support.
- Queue wait is outside `timeoutMs`; limits bound owned payloads, not engine RSS.
- Poppler is optional and runs through the existing subprocess service, outside the shell sandbox. Page pixel limits are checked after rasterization.
- Temporary output paths require a local execution world; consumers must copy retained files to their final destination.
- Existing browser Remote calls remain on `officeToPdf`; this service adds no generated Remote descriptor.
