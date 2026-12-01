---
kind: upgrade-guide
description: "Desktop expert tool text is JSON with observed execution settings and bounded delivery metadata."
---

# Read desktop expert results as JSON

English | [中文](guide.zh.md)

## Change

The bundled desktop expert tools render successful results as JSON instead of expert-name headings followed by prose. Single results retain `expert` and `answer`; batches retain `results` with each answer or failure. Results also report observed child execution settings and delivery metadata. Callers that parse the old text layout must change. This does not rewrite existing Session logs or update a separately installed community plugin.

## Migration

1. Parse the tool text as JSON. For a completed background job, parse `job_output`’s `text` as JSON. Check each batch item’s `ok` before using its `answer`; report failures separately.
2. Check `delivery.truncated`. When true, retrieve the complete saved result using `delivery.spill.retrievalHint` before evaluating missing answers. Do not rerun completed experts to recover an omitted inline answer. Missing or failed spill storage produces an explicit failure rather than a silently truncated success.
3. Read `execution` fields as observed values with sources; `null` with `unknown` is not a confirmed model setting. The report does not attest to the server’s reasoning-token allocation.
4. Keep the existing default delivery behavior: native calls wait and PTC calls return a job receipt. Set `background: true` or `background: false` to select explicitly. Background calls require Host jobs and collection tools. Confirm that the returned answer or collected job is valid JSON containing the expected expert result.
