/** Read-only ZIP view: no extraction, bounded native DEFLATE, and one validated directory. ZIP64 and encryption are refused. */
import { crc32, inflateRawSync } from 'node:zlib'
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { DeepseekChatImportFailureReason } from './types.ts'

/** An archive-level failure; conversations already committed remain stored. */
export class ExportSourceError extends Error {
  constructor(readonly reason: DeepseekChatImportFailureReason, message: string, options?: ErrorOptions) { super(message, options) }
}
/** A selected entry could not be decoded within its declared size and the deployment cap. */
export class ExportEntryError extends Error {
  constructor(message: string, readonly oversized: boolean, options?: ErrorOptions) { super(message, options) }
}
/** Validated central-directory metadata. */
export interface ExportEntryInfo {
  readonly name: string
  readonly size: number
  readonly originalSize: number
  readonly compression: number
}
/** Consumer of selected entries; rejection of one entry does not stop unrelated entries. */
export interface ExportStreamHandler {
  select(entry: ExportEntryInfo): boolean
  entry(entry: ExportEntryInfo, data: Uint8Array): Promise<void>
  reject(entry: ExportEntryInfo, error: ExportEntryError): void
}
/** Archive bytes stay borrowed and immutable for the reader's lifetime. */
export interface ExportArchive {
  read(name: string, signal: AbortSignal): Promise<Uint8Array | undefined>
  stream(handler: ExportStreamHandler, signal: AbortSignal): Promise<void>
}

/** Reject ambiguous, absolute, drive, backslash, traversal, and control-character paths, including unselected entries. */
function safePath(name: string): boolean {
  return name.length > 0 && !name.startsWith('/') && !/[\\:\u0000-\u001f\u007f]/u.test(name)
    && name.split('/').every((part, index, parts) => part !== '.' && part !== '..' && (part !== '' || index === parts.length - 1))
}

/**
 * Validate an ordinary single-disk ZIP before any selected entry is inflated. Local names and sizes must match the directory.
 * @param archive - Complete uploaded bytes, held read-only until import settles.
 * @param maxEntryBytes - Maximum compressed and uncompressed bytes of each selected entry.
 * @param signal - Cancellation checked before directory parsing and between entries.
 * @returns A reader that never writes archive paths to the filesystem.
 */
// oxlint-disable-next-line typescript/require-await -- Parser errors are rejected promises under the archive API.
export async function openExportArchive(archive: Uint8Array, maxEntryBytes: number, signal: AbortSignal): Promise<ExportArchive> {
  signal.throwIfAborted()
  const bytes = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength)
  const fail = (message: string): never => { throw new ExportSourceError('unreadable-archive', message) }
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break }
  }
  if (end < 0) return fail('The upload has no valid ZIP end record.')
  if (bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0) return fail('Multi-disk ZIP is unsupported.')
  const count = bytes.readUInt16LE(end + 10)
  const directorySize = bytes.readUInt32LE(end + 12)
  const directoryOffset = bytes.readUInt32LE(end + 16)
  if (count === 0xffff || count !== bytes.readUInt16LE(end + 8) || directoryOffset + directorySize !== end) return fail('ZIP64 or an invalid ZIP directory is unsupported.')
  const directory = new Map<string, ExportEntryInfo & { start: number; checksum: number }>()
  const ranges: { start: number; end: number }[] = []
  let cursor = directoryOffset
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) return fail('The ZIP directory is damaged.')
    const flags = bytes.readUInt16LE(cursor + 8)
    const compression = bytes.readUInt16LE(cursor + 10)
    const checksum = bytes.readUInt32LE(cursor + 16)
    const size = bytes.readUInt32LE(cursor + 20)
    const originalSize = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const next = cursor + 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32)
    if (next > end || size === 0xffffffff || originalSize === 0xffffffff || (flags & 1) !== 0 || ![0, 8].includes(compression)) return fail('The ZIP entry uses unsupported or invalid encoding.')
    const name = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    if (!safePath(name) || directory.has(name)) return fail('The ZIP contains an unsafe or duplicate path.')
    const mode = bytes.readUInt32LE(cursor + 38) >>> 16
    if ((mode & 0xf000) === 0xa000) return fail('ZIP symbolic links are unsupported.')
    const offset = bytes.readUInt32LE(cursor + 42)
    if (offset + 30 > directoryOffset || bytes.readUInt32LE(offset) !== 0x04034b50) return fail('The ZIP local header is damaged.')
    const localNameLength = bytes.readUInt16LE(offset + 26)
    const start = offset + 30 + localNameLength + bytes.readUInt16LE(offset + 28)
    if (start + size > directoryOffset || bytes.subarray(offset + 30, offset + 30 + localNameLength).toString('utf8') !== name
      || bytes.readUInt16LE(offset + 6) !== flags || bytes.readUInt16LE(offset + 8) !== compression) return fail('The ZIP local header differs from its directory.')
    if ((flags & 8) === 0 && (bytes.readUInt32LE(offset + 18) !== size || bytes.readUInt32LE(offset + 22) !== originalSize)) return fail('The ZIP local sizes differ from its directory.')
    ranges.push({ start: offset, end: start + size })
    directory.set(name, { name, size, originalSize, compression, start, checksum })
    cursor = next
  }
  if (cursor !== end) return fail('The ZIP directory length differs from its entries.')
  ranges.sort((a, b) => a.start - b.start)
  // oxlint-disable-next-line typescript/no-non-null-assertion -- index > 0 guarantees the previous array entry.
  if (ranges.some((range, index) => index > 0 && range.start < ranges[index - 1]!.end)) return fail('ZIP entries overlap.')
  // oxlint-disable-next-line typescript/require-await -- Entry errors are rejected promises under the archive API.
  const read = async (name: string, readSignal: AbortSignal): Promise<Uint8Array | undefined> => {
    readSignal.throwIfAborted()
    const entry = directory.get(name)
    if (entry === undefined) return undefined
    if (entry.size > maxEntryBytes || entry.originalSize > maxEntryBytes) throw new ExportEntryError(`${name} exceeds the ${maxEntryBytes}-byte entry limit.`, true)
    let data: Uint8Array
    try {
      data = entry.compression === 0 ? bytes.subarray(entry.start, entry.start + entry.size)
        : inflateRawSync(bytes.subarray(entry.start, entry.start + entry.size), {
          maxOutputLength: Math.max(1, Math.min(maxEntryBytes, entry.originalSize + 1)),
        })
    } catch (error) { throw new ExportEntryError(`${name} cannot be inflated within its declared size.`, true, { cause: error }) }
    if (data.length !== entry.originalSize) throw new ExportEntryError(`${name} has a different uncompressed size.`, data.length > maxEntryBytes)
    if (crc32(data) !== entry.checksum) throw new ExportEntryError(`${name} has an invalid CRC checksum.`, false)
    return data
  }
  return { read, stream: async (handler, streamSignal) => {
    for (const entry of directory.values()) {
      streamSignal.throwIfAborted()
      if (!handler.select(entry)) continue
      let data: Uint8Array | undefined
      try { data = await read(entry.name, streamSignal) } catch (error) {
        if (!(error instanceof ExportEntryError)) throw error
        handler.reject(entry, error); continue
      }
      if (data !== undefined) await handler.entry(entry, data)
      await nextTurn()
    }
  } }
}
