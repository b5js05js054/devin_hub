/**
 * Host-filesystem implementation of `ctx.fs`. Realpath-derived target identity makes aliases
 * share stale guards, and writes through a symlink update its target without replacing the link.
 * @module @deepseek-ai/dsh-fs-local
 */

import { Context } from '@deepseek-ai/cordis'
import { constants as bufferConstants } from 'node:buffer'
import { once } from 'node:events'
import { watch } from 'chokidar'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { FileSystem, FsError, FsPatchError, FsVersion } from '@deepseek-ai/dsh-fs'
import { applyHunks, type PatchHunk } from '@deepseek-ai/dsh-fs-patch'
import { unlink } from 'node:fs/promises'
import { trashNativePath } from '@deepseek-ai/dsh-native-command'
import type {
  FsDeleteOutcome,
  FsMoveOutcome,
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsPathInfo,
  FsTarget,
  FsWriteIntent,
  FsWriteOutcome,
  FsBytesWriteOutcome,
} from '@deepseek-ai/dsh-fs'
import {
  applyLiteralEdit,
  listDirectory,
  localDisplayPath,
  makeDirectoryExclusive,
  mutationError,
  normalizeLineEndings,
  probe,
  probeNoFollow,
  readForEdit,
  readByteWindow,
  readTextForDiff,
  readWholeBytes,
  readWholeText,
  renameExclusive,
  resolveLocalTarget,
  restoreLineEndings,
  startsWithByteOrderMark,
  streamWholeText,
  withByteOrderMark,
  writeFileAtomic,
} from './fsio.ts'
import type { FsIoInternals } from './fsio.ts'

/** Configuration for the local filesystem backend. */
export interface Config {
  /** Base directory for relative paths. Defaults to `process.cwd()`. */
  cwd?: string
  /**
   * Exclusive UTF-8 byte limit on each overwrite-diff side, capped by the
   * runtime's safe allocation/decode maximum. Defaults to 10 MiB.
   */
  diffBasisMaxBytes?: number
}

type ResolvedConfig = Required<Config>
const DEFAULT_DIFF_BASIS_MAX_BYTES = 10 * 1024 * 1024
const MAX_DIFF_BASIS_BYTES = Math.min(
  bufferConstants.MAX_LENGTH,
  bufferConstants.MAX_STRING_LENGTH,
)

/**
 * The host-filesystem backend. Reads resolve relative paths from {@link Config.cwd}
 * (a resolution default, NOT a containment boundary — see the filesystem
 * capability-seam Agent Note); enforce
 * containment with a stricter backend or a `tools/execute` permission plugin.
 */
export class LocalFileSystem extends FileSystem {
  override async watch(target: FsTarget, changed: (error?: Error) => void, signal: AbortSignal): Promise<() => Promise<void>> {
    signal.throwIfAborted()
    const path = resolve(this.processPath(target))
    const directory = (await this.stat(target, signal))?.type === 'directory'
    signal.throwIfAborted()
    const root = directory ? path : dirname(path)
    const watcher = watch(root, {
      ignoreInitial: true, depth: 0,
      ignored: entry => !directory && resolve(entry) !== root && resolve(entry) !== path,
    })
    watcher.on('all', (_event, entry) => {
      if (directory || resolve(entry) === path) changed()
    })
    watcher.on('error', (error) => { changed(error instanceof Error ? error : new Error(String(error))) })
    try {
      await once(watcher, 'ready', { signal })
      return () => watcher.close()
    } catch (error) {
      await watcher.close()
      throw error
    }
  }

  static Config: z<Config> = z.object({
    cwd: z.string().default(process.cwd()),
    diffBasisMaxBytes: z.number().default(DEFAULT_DIFF_BASIS_MAX_BYTES),
  })

  /** Validated config (schemastery applied the defaults before construction). */
  readonly config: ResolvedConfig
  /** Test hook forwarded to fsio for atomic-publication boundaries. */
  internals: FsIoInternals = {}
  /** Per-targetKey tail promise: serializes mutating ops so the read→guard→write
   * window can't interleave, making concurrent writes/edits deterministically
   * ordered (one wins, the rest see the new version and reject as stale). */
  private locks = new Map<string, Promise<unknown>>()

  constructor(ctx: Context, config: Config) {
    super(ctx)
    const resolved = config as ResolvedConfig
    if (!Number.isSafeInteger(resolved.diffBasisMaxBytes)
      || resolved.diffBasisMaxBytes <= 0
      || resolved.diffBasisMaxBytes > MAX_DIFF_BASIS_BYTES) {
      throw new Error(`fs-local: diffBasisMaxBytes must be a positive safe integer no greater than ${MAX_DIFF_BASIS_BYTES}`)
    }
    this.config = resolved
  }

  /** Run `op` with exclusive access to `targetKey` (FIFO per key). */
  private async withLock<T>(targetKey: string, op: () => Promise<T>): Promise<T> {
    const prior = this.locks.get(targetKey) ?? Promise.resolve()
    const run = prior.then(op, op)
    // Keep the chain alive but swallow this op's result/throw for the *next* waiter.
    const tail = run.then(() => undefined, () => undefined)
    this.locks.set(targetKey, tail)
    try {
      return await run
    } finally {
      if (this.locks.get(targetKey) === tail) {
        this.locks.delete(targetKey)
      }
    }
  }

  override async resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget> {
    if (opts?.signal?.aborted) throw new FsError('resolve aborted', 'FS_ABORTED')
    const local = await resolveLocalTarget(opts?.cwd ?? this.config.cwd, path)
    if (opts?.signal?.aborted) throw new FsError('resolve aborted', 'FS_ABORTED')
    return { targetKey: local.targetKey, displayPath: local.displayPath }
  }

  override processPath(target: FsTarget): string {
    return String(target.targetKey)
  }

  override processPathFromHostPath(hostPath: string): string | undefined {
    return isAbsolute(hostPath) ? resolve(hostPath) : undefined
  }

  override fileUrl(target: FsTarget): string {
    return pathToFileURL(this.processPath(target)).href
  }

  override contains(parent: FsTarget, child: FsTarget): boolean {
    const path = relative(this.processPath(parent), this.processPath(child))
    return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  }

  override async stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined> {
    if (signal?.aborted) throw new FsError('stat aborted', 'FS_ABORTED')
    const info = await probe(target.targetKey)
    if (signal?.aborted) throw new FsError('stat aborted', 'FS_ABORTED')
    if (!info) return undefined
    return { version: info.version, type: info.type, size: info.size }
  }

  override async lstat(path: string, opts?: { cwd?: string }, signal?: AbortSignal): Promise<FsPathInfo | undefined> {
    if (signal?.aborted) throw new FsError('lstat aborted', 'FS_ABORTED')
    if (path.trim().length === 0) throw new FsError('file_path must be a non-empty string', 'FS_NOT_FOUND')
    const cwd = opts?.cwd ?? this.config.cwd
    const info = await probeNoFollow(localDisplayPath(cwd, path))
    if (signal?.aborted) throw new FsError('lstat aborted', 'FS_ABORTED')
    if (!info) return undefined
    return { version: info.version, type: info.type, size: info.size }
  }

  override async readText(target: FsTarget, signal?: AbortSignal): Promise<string> {
    return readWholeText({ displayPath: target.displayPath, targetKey: target.targetKey }, signal)
  }

  override streamText(target: FsTarget, signal?: AbortSignal): Promise<AsyncIterable<string>> {
    return Promise.resolve(streamWholeText({ displayPath: target.displayPath, targetKey: target.targetKey }, signal))
  }

  override async readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array> {
    return readWholeBytes({ displayPath: target.displayPath, targetKey: target.targetKey }, signal, maxBytes, this.internals)
  }

  override async readByteRange(target: FsTarget, range: { offset: number; length: number }, signal?: AbortSignal): Promise<Uint8Array> {
    return readByteWindow({ displayPath: target.displayPath, targetKey: target.targetKey }, range, signal)
  }

  override async listDir(target: FsTarget, signal?: AbortSignal): Promise<FsDirEntry[]> {
    const entries = await listDirectory({ displayPath: target.displayPath, targetKey: target.targetKey }, signal)
    return entries.map(entry => ({
      name: entry.name,
      type: entry.type,
      target: { targetKey: entry.target.targetKey, displayPath: entry.target.displayPath },
      ...(entry.version !== undefined ? { version: entry.version } : {}),
      ...(entry.size !== undefined ? { size: entry.size } : {}),
    }))
  }

  override async makeDirectory(target: FsTarget, signal?: AbortSignal): Promise<void> {
    return this.withLock(target.targetKey, () => makeDirectoryExclusive(target, signal))
  }

  override async rename(from: FsTarget, to: FsTarget, signal?: AbortSignal): Promise<void> {
    return this.withLock(from.targetKey, () => renameExclusive(from, to, signal))
  }

  override async trash(target: FsTarget, signal?: AbortSignal): Promise<void> {
    return this.withLock(target.targetKey, async () => {
      signal?.throwIfAborted()
      try {
        await trashNativePath(this.processPath(target), signal ?? new AbortController().signal)
      } catch (cause) {
        throw new FsError(`cannot trash "${target.displayPath}"`, 'FS_IO_ERROR', { cause })
      }
    })
  }

  override writeBytes(
    target: FsTarget, content: Uint8Array, expected?: FsWriteIntent, signal?: AbortSignal,
  ): Promise<FsBytesWriteOutcome> {
    const bytes = Uint8Array.from(content)
    const destination = { ...target }
    const intent = expected === undefined ? undefined : { ...expected }
    return this.withLock(destination.targetKey, async () => {
      if (signal?.aborted) throw new FsError('write aborted', 'FS_ABORTED')
      const existing = await probe(destination.targetKey)
      if (existing !== null && existing.type !== 'file') {
        throw new FsError(`cannot write "${destination.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
      }
      if (intent?.kind === 'replaceIfVersion' && existing?.version !== intent.version) {
        throw new FsError(`cannot write "${destination.displayPath}": file changed since observation`, 'FS_STALE_VERSION')
      }
      if (intent?.kind === 'createIfAbsent' && existing !== null) {
        throw new FsError(`cannot overwrite existing "${destination.displayPath}" without reading it first`, 'FS_NOT_OBSERVED')
      }
      await writeFileAtomic(
        destination.targetKey, bytes, existing?.mode, signal, this.internals,
        intent === undefined ? undefined : { displayPath: destination.displayPath, ...intent },
      )
      return {
        operation: existing === null ? 'create' : 'update',
        version: this.versionAfterWrite(await probe(destination.targetKey), destination),
      }
    })
  }

  override async writeText(
    target: FsTarget,
    content: string,
    expected?: FsWriteIntent,
    signal?: AbortSignal,
  ): Promise<FsWriteOutcome> {
    return this.withLock(target.targetKey, async () => {
      const existing = await probe(target.targetKey)
      if (existing && existing.type !== 'file') {
        throw new FsError(`cannot write "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
      }

      if (expected?.kind === 'replaceIfVersion') {
        // Stale guard: the file must still exist at the version the owner observed.
        if (!existing) throw new FsError(`cannot write "${target.displayPath}": file no longer exists`, 'FS_STALE_VERSION')
        if (existing.version !== expected.version) {
          throw new FsError(`cannot write "${target.displayPath}": file changed since it was read`, 'FS_STALE_VERSION')
        }
      } else if (expected?.kind === 'createIfAbsent' && existing) {
        // createIfAbsent onto an existing file: a blind overwrite — require a read first.
        throw new FsError(`cannot overwrite existing "${target.displayPath}" without reading it first`, 'FS_NOT_OBSERVED')
      }
      // No expectation means an unconditional but still atomic write.

      // Capture an optional contextual-diff basis before the write. The bounded
      // reader checks the opened file itself, so an external replacement after
      // `probe()` cannot turn this best-effort presentation read into an
      // unbounded allocation. Either side at/above the configured limit yields
      // `before: null`; consumers retain their whole-file fallback.
      const diffable = existing !== null
        && Buffer.byteLength(content, 'utf8') < this.config.diffBasisMaxBytes
      const before = diffable
        ? await readTextForDiff(target.targetKey, this.config.diffBasisMaxBytes, signal)
        : null
      // Reads never expose a byte-order mark, so a caller rewriting what it read cannot carry
      // one; the replaced file's mark is kept here instead.
      const marked = existing !== null && await startsWithByteOrderMark(target.targetKey)
      await writeFileAtomic(
        target.targetKey,
        withByteOrderMark(content, marked),
        existing?.mode,
        signal,
        this.internals,
        expected === undefined ? undefined : { displayPath: target.displayPath, ...expected },
      )
      const after = await probe(target.targetKey)
      return {
        operation: existing ? 'update' : 'create',
        version: this.versionAfterWrite(after, target),
        before,
        // LF-normalized to share the diff basis with `before` (also LF): a CRLF
        // overwrite must not read as every line changed. Line-ending restoration
        // is a storage detail the applied-hunk diff ignores.
        after: normalizeLineEndings(content),
      }
    })
  }

  override async editText(
    target: FsTarget,
    edit: FsEditRequest,
    expected?: { version: FsVersion },
    signal?: AbortSignal,
  ): Promise<FsEditOutcome> {
    return this.withLock(target.targetKey, async () => {
      const existing = await probe(target.targetKey)
      // Stale guard before literal matching: an edit based on an old read reports
      // FS_STALE_VERSION, not FS_EDIT_NOT_FOUND/FS_AMBIGUOUS_EDIT against newer content.
      // Missing targets use the same stale code on guarded and unconditional edit paths.
      if (!existing) throw new FsError(`cannot edit "${target.displayPath}": file changed since it was read`, 'FS_STALE_VERSION')
      if (existing.type !== 'file') throw new FsError(`cannot edit "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
      // expected === undefined: unconditional edit of the current content — no
      // version guard. Still inside the per-target lock, so the read→match→write
      // window is serialized and atomic.
      if (expected && existing.version !== expected.version) {
        throw new FsError(`cannot edit "${target.displayPath}": file changed since it was read`, 'FS_STALE_VERSION')
      }

      const original = await readForEdit(target.targetKey, target.displayPath, signal)
      const steps = [edit, ...edit.then ?? []]
      let edited = { content: original.content }
      for (const [index, step] of steps.entries()) {
        try {
          edited = applyLiteralEdit(edited.content, step.oldString, step.newString, step.replaceAll, target.displayPath)
        } catch (error) {
          // A later replacement searched text an earlier one produced, so its message names which step failed.
          if (index === 0 || !(error instanceof FsError)) throw error
          throw new FsError(
            `replacement ${index + 1} of ${steps.length}, searching the text the earlier replacements produced: ${error.message}`,
            error.code,
            { cause: error },
          )
        }
      }
      const content = withByteOrderMark(restoreLineEndings(edited.content, original.lineEndings), original.byteOrderMark)
      await writeFileAtomic(target.targetKey, content, existing.mode, signal, this.internals)

      const after = await probe(target.targetKey)
      return {
        version: this.versionAfterWrite(after, target),
        // The LF-normalized before/after text (the applied-hunk diff basis);
        // line-ending restoration is a storage detail the diff ignores.
        before: original.content,
        after: edited.content,
      }
    })
  }

  override async patchText(
    target: FsTarget, hunks: readonly PatchHunk[], expected?: { version: FsVersion }, signal?: AbortSignal,
  ): Promise<FsEditOutcome> {
    return this.withLock(target.targetKey, async () => {
      const existing = await this.patchSource(target, expected, signal)
      const original = await readForEdit(target.targetKey, target.displayPath, signal)
      const result = applyHunks(original.content, hunks)
      if (!result.ok) throw new FsPatchError(target.displayPath, result.failure)
      const stored = withByteOrderMark(restoreLineEndings(result.after, original.lineEndings), original.byteOrderMark)
      await writeFileAtomic(target.targetKey, stored, existing.mode, signal, this.internals,
        { displayPath: target.displayPath, version: existing.version })
      return { version: this.versionAfterWrite(await probe(target.targetKey), target), before: original.content, after: result.after }
    })
  }

  override async deleteFile(target: FsTarget, expected?: { version: FsVersion }, signal?: AbortSignal): Promise<FsDeleteOutcome> {
    return this.withLock(target.targetKey, async () => {
      const existing = await this.patchSource(target, expected, signal)
      const before = await readTextForDiff(target.targetKey, this.config.diffBasisMaxBytes, signal)
      await this.removePatchSource(target, existing.version, signal)
      return { before }
    })
  }

  override async moveFile(
    source: FsTarget, destination: FsTarget, options: Parameters<FileSystem['moveFile']>[2], signal?: AbortSignal,
  ): Promise<FsMoveOutcome> {
    if (source.targetKey === destination.targetKey) {
      throw new FsError('cannot move a file to itself', 'FS_SAME_TARGET')
    }
    const [first, second] = source.targetKey < destination.targetKey
      ? [source.targetKey, destination.targetKey] as const : [destination.targetKey, source.targetKey] as const
    return this.withLock(first, () => this.withLock(second, async () => {
      const existing = await this.patchSource(source, options.expectedSource, signal)
      const original = await readForEdit(source.targetKey, source.displayPath, signal)
      const applied = options.hunks === undefined
        ? { ok: true as const, after: original.content } : applyHunks(original.content, options.hunks)
      if (!applied.ok) throw new FsPatchError(source.displayPath, applied.failure)
      const current = await probe(destination.targetKey)
      if (current !== null && current.type !== 'file') throw new FsError('move destination is not a regular file', 'FS_NOT_REGULAR_FILE')
      const intent = options.expectedDestination
      if (intent?.kind === 'createIfAbsent' && current !== null) throw new FsError('move destination has not been read', 'FS_NOT_OBSERVED')
      if (intent?.kind === 'replaceIfVersion' && current?.version !== intent.version) throw new FsError('move destination changed since it was read', 'FS_STALE_VERSION')
      const before = current === null ? null : await readTextForDiff(destination.targetKey, this.config.diffBasisMaxBytes, signal)
      const stored = withByteOrderMark(restoreLineEndings(applied.after, original.lineEndings), original.byteOrderMark)
      await writeFileAtomic(destination.targetKey, stored, current?.mode, signal, this.internals,
        intent === undefined ? undefined : { displayPath: destination.displayPath, ...intent })
      const destinationOutcome: FsWriteOutcome = {
        operation: current === null ? 'create' : 'update', before, after: applied.after,
        version: this.versionAfterWrite(await probe(destination.targetKey), destination),
      }
      const sourceBefore = Buffer.byteLength(original.content, 'utf8') < this.config.diffBasisMaxBytes ? original.content : null
      try {
        // Destination publication is the commit point; cancellation cannot leave an unreported copy.
        await this.removePatchSource(source, existing.version)
      } catch (error) {
        if (!(error instanceof FsError)) throw error
        return { sourceBefore, destination: destinationOutcome, sourceDeleted: false,
          sourceFailure: { code: error.code, message: error.message } }
      }
      return { sourceBefore, destination: destinationOutcome, sourceDeleted: true }
    }))
  }

  private async patchSource(target: FsTarget, expected?: { version: FsVersion }, signal?: AbortSignal) {
    if (signal?.aborted) throw new FsError('file mutation aborted', 'FS_ABORTED')
    const existing = await probe(target.targetKey)
    if (existing === null || (expected !== undefined && existing.version !== expected.version)) {
      throw new FsError('file changed since it was read', 'FS_STALE_VERSION')
    }
    if (existing.type !== 'file') throw new FsError('not a regular file', 'FS_NOT_REGULAR_FILE')
    return existing
  }

  private async removePatchSource(target: FsTarget, version: FsVersion, signal?: AbortSignal): Promise<void> {
    await this.patchSource(target, { version }, signal)
    if (signal?.aborted) throw new FsError('file removal aborted', 'FS_ABORTED')
    try { await unlink(target.targetKey) } catch (error) { throw mutationError('delete', target.displayPath, error) }
  }

  /* v8 ignore next 5 -- the post-write probe finding the file absent requires a
   * concurrent unlink between rename and stat; fall back to a sentinel version. */
  private versionAfterWrite(after: { version: FsVersion } | null, target: FsTarget): FsVersion {
    if (after) return after.version
    return FsVersion(`missing:${target.targetKey}`)
  }
}

export default LocalFileSystem
