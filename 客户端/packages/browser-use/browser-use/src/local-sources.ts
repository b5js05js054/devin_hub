/** Inline v3 mappings for scripts observed in the selected page's main execution context. */
import { SourceMap } from 'node:module'
import type { DebugPosition, DebugScript } from './local-debug-types.ts'

function inlineMap(address: string): SourceMap | undefined {
  if (address.length > 24 * 1024) return undefined
  const encoded = /^data:application\/json(?:;charset=utf-8)?;base64,([a-z0-9+/]+={0,2})$/iu.exec(address)?.[1]
  if (!encoded) return undefined
  try {
    const map: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
    if (!map || typeof map !== 'object' || !('version' in map) || map.version !== 3
      || !('sources' in map) || !Array.isArray(map.sources) || map.sources.length > 64
      || !('mappings' in map) || typeof map.mappings !== 'string' || map.mappings.length > 8_192
      || !/^[A-Za-z0-9+/;,]*$/u.test(map.mappings)) return undefined
    return new SourceMap({ version: 3, file: '', sourceRoot: '', names: [], sourcesContent: [],
      sources: map.sources.map((_value, i) => String(i + 1)), mappings: map.mappings })
  } catch { return undefined }
}

/** One bounded table per attachment, with opaque script numbers for its user. */
export class LocalSources {
  readonly scripts: DebugScript[] = []
  private readonly entries = new Map<string, { script: DebugScript; mapping?: SourceMap }>()

  /** @param parsed - CDP parsed script fields. @param origin - selected origin. */
  record(parsed: Record<string, unknown>, origin: string): void {
    if (this.entries.size >= 32 || typeof parsed.scriptId !== 'string' || parsed.scriptId.length > 32 || this.entries.has(parsed.scriptId)
      || typeof parsed.url !== 'string' || parsed.url.length > 16_384 || URL.parse(parsed.url)?.origin !== origin
      || typeof parsed.endLine !== 'number' || !Number.isSafeInteger(parsed.endLine) || parsed.endLine < 0) return
    const address = typeof parsed.sourceMapURL === 'string' ? parsed.sourceMapURL : ''
    const inline = address.startsWith('data:')
    const mapping = inline ? inlineMap(address) : undefined
    const script: DebugScript = { id: this.entries.size + 1, lines: Math.min(parsed.endLine + 1, 1_000_000),
      map: !address ? 'none' : mapping ? 'inline' : inline ? 'unsupported' : 'external' }
    this.entries.set(parsed.scriptId, { script, ...(mapping ? { mapping } : {}) })
    this.scripts.push(script)
  }

  /** @param id - script number from this attachment. @param line - one-based user line. @returns CDP location when in range. */
  location(id: unknown, line: unknown): { scriptId: string; lineNumber: number; columnNumber: number } | undefined {
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) return undefined
    for (const [scriptId, { script }] of this.entries) {
      if (script.id === id && line <= script.lines) return { scriptId, lineNumber: line - 1, columnNumber: 0 }
    }
    return undefined
  }

  /** @param location - generated CDP location. @returns bounded coordinates for known scripts. */
  position(location: Record<string, unknown>): DebugPosition | undefined {
    const { scriptId, lineNumber, columnNumber } = location
    const entry = typeof scriptId === 'string' ? this.entries.get(scriptId) : undefined
    if (!entry || typeof lineNumber !== 'number' || !Number.isSafeInteger(lineNumber) || lineNumber < 0 || lineNumber >= entry.script.lines
      || typeof columnNumber !== 'number' || !Number.isSafeInteger(columnNumber) || columnNumber < 0 || columnNumber > 1_000_000) return undefined
    const position = { script: entry.script.id, line: lineNumber + 1, column: columnNumber + 1 }
    const mapped = entry.mapping?.findEntry(lineNumber, columnNumber)
    if (!mapped || !('originalSource' in mapped) || mapped.generatedLine !== lineNumber) return position
    const source = Number(mapped.originalSource)
    if (!Number.isInteger(source) || source < 1 || source > 64 || !(mapped.originalLine >= 0 && mapped.originalLine < 1_000_000)
      || !(mapped.originalColumn >= 0 && mapped.originalColumn < 1_000_000)) return position
    return { ...position, original: { source, line: mapped.originalLine + 1, column: mapped.originalColumn + 1 } }
  }
}
