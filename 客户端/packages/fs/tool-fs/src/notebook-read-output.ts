/** Typed, replayable notebook projections and complete-result byte accounting. */
import { FsError } from '@deepseek-ai/dsh-fs'
import type { InferValue, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import type { ReadToolCaps } from './read.ts'

const countSchema = { oneOf: [{ type: 'integer' }, { type: 'null' }] } as const

/** Canonical cell window; stored outputs are summaries, never an execution result. */
export const notebookReadSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    offset: { type: 'integer', required: true },
    total_cells: { type: 'integer', required: true },
    executed: { type: 'boolean', const: false, required: true },
    truncated: { type: 'boolean', required: true },
    next_offset: { type: 'integer' },
    cells: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          cell_index: { type: 'integer', required: true },
          cell_id: { type: 'string' },
          cell_type: { type: 'string', required: true },
          source: { type: 'string', required: true },
          source_truncated: { type: 'boolean', required: true },
          execution_count: countSchema,
          outputs_truncated: { type: 'boolean', required: true },
          outputs: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                output_type: { type: 'string', enum: ['stream', 'execute_result', 'display_data', 'error'], required: true },
                name: { type: 'string', enum: ['stdout', 'stderr'] },
                execution_count: countSchema,
                text: { type: 'string', required: true },
                truncated: { type: 'boolean', required: true },
                media: {
                  type: 'array', required: true,
                  items: {
                    type: 'object', additionalProperties: false,
                    properties: {
                      mime_type: { type: 'string', required: true },
                      encoded_bytes: { type: 'integer', required: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const satisfies ValueSchemaSpec

/** Validated canonical notebook output shared with the tool's renderer. */
export type NotebookReadValue = InferValue<typeof notebookReadSchema>
/** One validated, unbounded cell's text and safe media descriptions. */
export interface StoredCell {
  cell_index: number
  cell_id?: string
  cell_type: string
  source: string[]
  execution_count?: number | null
  outputs: {
    output_type: 'stream' | 'execute_result' | 'display_data' | 'error'
    name?: 'stdout' | 'stderr'
    execution_count?: number | null
    text: string[]
    media: { mime_type: string; encoded_bytes: number }[]
  }[]
}

type CellValue = NotebookReadValue['cells'][number]

/** Return a UTF-16-bounded prefix without splitting a surrogate pair. */
function clip(parts: readonly string[], maximum: number): { text: string; truncated: boolean } {
  let text = ''
  let truncated = false
  for (const part of parts) {
    const remaining = maximum - text.length
    if (part.length <= remaining) {
      text += part
    } else {
      let end = remaining
      const last = part.charCodeAt(end - 1)
      if (last >= 0xD800 && last <= 0xDBFF) end--
      text += part.slice(0, Math.max(0, end))
      truncated = true
      break
    }
  }
  const last = text.charCodeAt(text.length - 1)
  if (truncated && last >= 0xD800 && last <= 0xDBFF) text = text.slice(0, -1)
  return { text, truncated }
}

function projectCell(cell: StoredCell, maximum: number, items: number): CellValue {
  const source = clip(cell.source, maximum)
  let remaining = maximum
  const outputs = cell.outputs.slice(0, items).map((output) => {
    const text = clip(output.text, remaining)
    remaining -= text.text.length
    const media = output.media.slice(0, items).map(item => ({ ...item, mime_type: clip([item.mime_type], maximum).text }))
    return {
      output_type: output.output_type,
      ...output.name === undefined ? {} : { name: output.name },
      ...output.execution_count === undefined ? {} : { execution_count: output.execution_count },
      text: text.text,
      truncated: text.truncated || media.length < output.media.length
        || media.some((item, index) => item.mime_type !== output.media[index]?.mime_type),
      media,
    }
  })
  return {
    cell_index: cell.cell_index,
    ...cell.cell_id === undefined ? {} : { cell_id: cell.cell_id },
    cell_type: cell.cell_type, source: source.text, source_truncated: source.truncated,
    ...cell.execution_count === undefined ? {} : { execution_count: cell.execution_count },
    outputs, outputs_truncated: outputs.length < cell.outputs.length,
  }
}

/** Render historical contents as text, without embedding JSON or encoded media.
 * @param value - canonical notebook window.
 * @returns model-facing text; persisted metadata separately retains the same window.
 */
export function renderNotebook(value: NotebookReadValue): string {
  const lines = [
    `<path>${value.path}</path>`, '<type>notebook</type>',
    'Historical notebook contents; cells were not executed. Stored outputs may be stale.',
    `Cells ${value.offset}–${value.offset + value.cells.length} of ${value.total_cells} (zero-based, end exclusive).`,
  ]
  for (const cell of value.cells) {
    lines.push('', `Cell ${cell.cell_index} (${cell.cell_id === undefined ? '' : `id ${cell.cell_id}, `}${cell.cell_type})`)
    if (cell.execution_count !== undefined) lines.push(`Stored execution_count: ${cell.execution_count}`)
    lines.push(`Source${cell.source_truncated ? ' (truncated)' : ''}:`, cell.source)
    for (const output of cell.outputs) {
      lines.push(`Stored ${output.output_type}${output.name === undefined ? '' : ` ${output.name}`}${output.execution_count === undefined ? '' : ` (execution_count: ${output.execution_count})`}${output.truncated ? ' (truncated)' : ''}:`, output.text)
      for (const media of output.media) lines.push(`[${media.mime_type}: ${media.encoded_bytes} encoded bytes omitted]`)
    }
    if (cell.outputs_truncated) lines.push('[Stored outputs truncated]')
  }
  if (value.truncated) lines.push('', '[Notebook content truncated by configured limits]')
  if (value.next_offset !== undefined) lines.push(`Continue with offset=${value.next_offset}.`)
  return lines.join('\n')
}

function emittedBytes(value: NotebookReadValue): number {
  // Account for the execution result as well as the durable content/meta pair.
  return Buffer.byteLength(JSON.stringify({ isError: false, value, content: [{ type: 'text', text: renderNotebook(value) }], meta: value }))
}

/** Build a cell window within the entire canonical/rendered/persisted byte budget.
 * @param path - provider-owned operation-time path.
 * @param offset - zero-based first cell.
 * @param total - complete notebook cell count.
 * @param cells - selected validated historical cells.
 * @param caps - shared deployment read limits.
 * @returns bounded output, or FS_TOO_LARGE if even one minimal cell cannot fit.
 */
export function notebookWindow(
  path: string, offset: number, total: number, cells: readonly StoredCell[], caps: ReadToolCaps,
): NotebookReadValue {
  const result = (selected: CellValue[], clipped: boolean): NotebookReadValue => {
    const next = offset + selected.length
    return {
      path, offset, total_cells: total, executed: false,
      truncated: clipped || selected.some(cell => cell.source_truncated || cell.outputs_truncated
        || cell.outputs.some(output => output.truncated)),
      cells: selected, ...next < total ? { next_offset: next } : {},
    }
  }
  const tooLarge = () => new FsError('Notebook result cannot fit readMaxBytes. Increase readMaxBytes or request a smaller cell window.', 'FS_TOO_LARGE')
  if (cells.length === 0) {
    const empty = result([], false)
    if (emittedBytes(empty) > caps.maxBytes) throw tooLarge()
    return empty
  }
  const selected: CellValue[] = []
  // A summary occupies at least one byte; this bounds retained item counts even before final byte accounting.
  const itemLimit = caps.maxBytes
  for (const cell of cells) {
    const full = projectCell(cell, caps.maxLineLength, itemLimit)
    const candidate = result([...selected, full], false)
    if (emittedBytes(candidate) > caps.maxBytes) break
    selected.push(full)
  }
  if (selected.length === cells.length) return result(selected, false)
  if (selected.length > 0 && emittedBytes(result(selected, true)) <= caps.maxBytes) return result(selected, true)
  // Adding the truncation footer can exceed a previously exact page budget.
  // Refit its last cell, dropping earlier tails only when even a minimal cell cannot fit.
  // selected is a prefix of the nonempty cells window, so both indices below are in range.
  let cell = cells[Math.max(0, selected.length - 1)] as StoredCell
  if (selected.length > 0) selected.pop()
  const fits = (chars: number, items: number) => emittedBytes(result([...selected, projectCell(cell, chars, items)], true)) <= caps.maxBytes
  while (!fits(0, 0)) {
    if (selected.length === 0) throw tooLarge()
    selected.pop()
    cell = cells[selected.length] as StoredCell
  }
  // Retain as many stored output summaries as fit, then the longest text prefix.
  const maximum = (upper: number, accepts: (value: number) => boolean) => {
    let low = 0
    let high = upper
    while (low < high) {
      const middle = low + Math.ceil((high - low) / 2)
      if (accepts(middle)) low = middle
      else high = middle - 1
    }
    return low
  }
  const maximumItems = cell.outputs.reduce((size, output) => Math.max(size, output.media.length), cell.outputs.length)
  const items = maximum(Math.min(itemLimit, maximumItems), value => fits(0, value))
  const chars = maximum(caps.maxLineLength, value => fits(value, items))
  return result([...selected, projectCell(cell, chars, items)], true)
}
