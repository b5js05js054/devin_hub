/** Complete expert-result JSON with exact UTF-8 limits and lossless spill retrieval. */

/** Default complete-result byte budget. */
export const DEFAULT_MAX_RESULT_BYTES = 32 * 1024
/** Smallest supported complete-result byte budget. */
export const MIN_MAX_RESULT_BYTES = 4096

/**
 * Validate the complete-result byte budget.
 * @param {unknown} value - Configured byte limit.
 * @returns {number} Validated byte limit.
 */
export function normalizeMaxResultBytes(value) {
  if (value === undefined) return DEFAULT_MAX_RESULT_BYTES
  if (!Number.isInteger(value)) throw new Error(`expertTools.maxResultBytes must be an integer (got ${JSON.stringify(value)})`)
  if (value < MIN_MAX_RESULT_BYTES) throw new Error(`expertTools.maxResultBytes must be at least ${MIN_MAX_RESULT_BYTES} bytes`)
  return value
}

function bytesOf(value) {
  return Buffer.byteLength(renderSummonResult(value))
}

/** Return the longest complete prefix within the UTF-8 byte allowance. */
function utf8Prefix(text, maxBytes) {
  let bytes = 0
  let end = 0
  for (const point of text) {
    bytes += Buffer.byteLength(point)
    if (bytes > maxBytes) break
    end += point.length
  }
  return text.slice(0, end)
}

function withStableBytes(value, maxBytes, truncated, spill) {
  let bytes = 0
  let result
  for (let i = 0; i < 8; i++) {
    result = {
      ...value,
      delivery: {
        bytes,
        maxBytes,
        truncated,
        ...(spill ? { spill } : {}),
      },
    }
    const next = bytesOf(result)
    if (next === bytes) return { ...result, delivery: { ...result.delivery, bytes: next } }
    bytes = next
  }
  return { ...result, delivery: { ...result.delivery, bytes: bytesOf(result) } }
}

/**
 * Render the compact JSON used for native delivery, job storage and byte accounting.
 * @param {object} value - Prepared summon result.
 * @returns {string} UTF-8 JSON text.
 */
export function renderSummonResult(value) {
  return JSON.stringify(value)
}

/**
 * Prepare one complete summon result. Oversized results are stored verbatim and
 * replaced by a bounded retrieval reference; storage failure rejects the call.
 * @param {object} value - Raw result envelope without delivery metadata.
 * @param {object} options - Result budget and optional spill dependencies.
 * @returns {Promise<object>} Inline or spilled result envelope.
 */
export async function prepareSummonResult(value, options = {}) {
  const maxBytes = normalizeMaxResultBytes(options.maxResultBytes)
  const inline = withStableBytes(value, maxBytes, false)
  if (bytesOf(inline) <= maxBytes) return inline

  const raw = JSON.stringify(value, null, 2)
  const spillStore = options.spillStore
  if (!spillStore || typeof spillStore.saveText !== 'function') throw new Error(`专家结果超过 ${maxBytes} 字节，且 spillStore 不可用；未返回截断结果`)
  let ref
  try {
    ref = await spillStore.saveText({
      owner: options.owner,
      source: options.source,
      suggestedName: options.suggestedName ?? 'summon-result.json',
      content: raw,
    })
  } catch (error) {
    throw new Error(`专家结果超过 ${maxBytes} 字节，完整结果保存失败：${error?.message ?? error}`)
  }
  if (!ref || typeof ref.locator !== 'string' || typeof ref.bytes !== 'number' || typeof ref.retrievalHint !== 'string') {
    throw new Error('专家结果超过字节上限，但 spillStore 返回了无效回读引用')
  }
  if (raw.split('\n').some(line => line.length > 2000)) {
    const chunks = []
    for (let offset = 0; offset < raw.length; offset += 256) chunks.push(JSON.stringify(raw.slice(offset, offset + 256)))
    let readable
    try {
      readable = await spillStore.saveText({
        owner: options.owner, source: options.source, suggestedName: 'summon-result-chunks.jsonl',
        content: chunks.join('\n') + '\n',
      })
    } catch (_copyError) {
      // The original JSON is durable even when its line-readable copy is unavailable.
      return fitSpillSummary(value, maxBytes, ref)
    }
    if (!readable || typeof readable.locator !== 'string' || typeof readable.retrievalHint !== 'string') {
      return fitSpillSummary(value, maxBytes, ref)
    }
    ref = { ...ref, readable, retrievalHint: `${ref.retrievalHint} Long JSON lines may be truncated by read. Read all lines of ${JSON.stringify(readable.locator)} using offset/limit; JSON.parse each line, join the strings without separators, then JSON.parse the joined text to recover the complete result.` }
  }
  return fitSpillSummary(value, maxBytes, ref)
}

/** Keep the largest error previews that fit alongside the recovery reference. */
function fitSpillSummary(value, maxBytes, ref) {
  const preview = (item, budget) => {
    const text = item?.ok !== true && typeof item?.error === 'string' ? utf8Prefix(item.error, budget) : ''
    return text ? { error: text } : {}
  }
  let summary
  if (Array.isArray(value.results)) {
    const shared = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'results' && key !== 'answer' && key !== 'error' && key !== 'delivery'))
    summary = budget => ({ ...shared, results: value.results.map(item => ({ expert: item?.expert, ok: item?.ok === true, ...preview(item, budget) })) })
  } else {
    summary = budget => ({ expert: value.expert, ...(value.ok === undefined ? {} : { ok: value.ok }), execution: value.execution, ...preview(value, budget) })
  }
  const at = budget => withStableBytes(summary(budget), maxBytes, true, ref)
  let low = 0
  let high = 512
  let result = at(high)
  if (result.delivery.bytes <= maxBytes) return result
  result = at(0)
  if (result.delivery.bytes > maxBytes) throw new Error(`专家结果引用仍超过 ${maxBytes} 字节；未返回截断结果`)
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    const candidate = at(middle)
    if (candidate.delivery.bytes <= maxBytes) {
      low = middle
      result = candidate
    } else high = middle - 1
  }
  return result
}
