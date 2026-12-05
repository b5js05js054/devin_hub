/** Human-selected development operations bound to one verified SSH helper lifetime. */
import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { Config as SshConfig } from '@deepseek-ai/dsh-ssh'
import type { Config as LanguageConfig } from '@deepseek-ai/dsh-lsp-stdio'
import type { LspQueryResult, LspService } from '@deepseek-ai/dsh-lsp'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { SubprocessRuntime, SubprocessTerminalHandle } from '@deepseek-ai/dsh-subprocess'
import { WorkspacePreview } from './preview.ts'
import { readDevelopmentPage, type DevelopmentPage } from './development-page.ts'

/** One deployment-owned row in the local profile. */
export interface WorkspaceChoice {
  /** Stable ID the operator enters to select this configured workspace. */
  id: string
  /** Display name shown beside the alias and remote directory. */
  label: string
  /** Existing SSH alias, pinned helper and authorized remote directory. */
  ssh: SshConfig
  /** Language servers installed on the selected remote host and their file mappings. */
  language: LanguageConfig
  /** Optional HTTP service reserved for this workspace on the remote loopback interface. */
  preview?: DevelopmentPage
}

/** Services installed together in a fresh private context for exactly one selected row. */
export interface World {
  root: string
  signal: AbortSignal
  fs: Pick<FileSystem, 'resolve' | 'processPath' | 'contains' | 'stat' | 'listDir' | 'readBytes' | 'writeText'>
  lsp: Pick<LspService, 'query'>
  subprocess: Pick<SubprocessRuntime, 'terminalEnvironment' | 'spawnTerminal' | 'resolveExecutable' | 'spawn'>
  close(): Promise<void>
}

/** Deployment-configured bounds on interactive file access and PTY teardown. */
export interface Limits {
  /** Maximum UTF-8 bytes read, saved or displayed for a single document. */
  maxFileBytes: number
  /** Milliseconds given to an owned terminal or preview process to terminate. */
  terminalGraceMs: number
}

function describe(choice: WorkspaceChoice) {
  return { id: choice.id, label: choice.label, host: choice.ssh.host, directory: choice.ssh.workspace }
}

type Identity = ReturnType<typeof describe> & { generation: Branded<'SshWorkspaceGeneration'> }
type OpenWorld = (choice: WorkspaceChoice, signal: AbortSignal) => Promise<World>

/** Selection owns the entire opening, active and closing lifetime, including failed handshakes. */
export class WorkspaceDesk {
  private slot?: { controller: AbortController; opening: Promise<WorkspaceSession>; closed?: Promise<void> } | undefined
  constructor(private readonly rows: readonly WorkspaceChoice[], private readonly open: OpenWorld, private readonly limits: Limits) {
    if (!rows.length || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Configure at least one workspace and use unique IDs.')
    for (const row of rows) {
      if (row.preview && (!Number.isSafeInteger(row.preview.port) || row.preview.port < 1 || row.preview.port > 65535 || !Number.isSafeInteger(row.preview.timeoutMs) || row.preview.timeoutMs < 1 || row.preview.timeoutMs > 2_147_483_647)) throw new Error('Configure a valid loopback HTTP port and timeout.')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(row.id) || !row.label.trim() || !posix.isAbsolute(row.ssh.workspace) || /[\u0000-\u001f\u007f]/u.test(row.label + row.ssh.workspace)) throw new Error('Invalid workspace name or remote directory.')
    }
    if (![limits.maxFileBytes, limits.terminalGraceMs].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('Workspace size and time limits must be positive integers.')
  }

  /**
   * List the configured targets before connecting.
   * @returns the ID, display label, host alias and requested directory for each workspace.
   */
  choices(): ReturnType<typeof describe>[] { return this.rows.map(describe) }

  /**
   * Open the selected profile entry after the previous connection has closed.
   * @param id - an ID displayed by the workspace list.
   * @returns the session bound to the verified directory and this connection's lifetime.
   */
  async connect(id: string): Promise<WorkspaceSession> {
    if (this.slot) throw new Error('Disconnect the current workspace before connecting.')
    const row = this.rows.find(choice => choice.id === id)
    if (!row) throw new Error('Choose a workspace ID from the list.')
    const controller = new AbortController()
    const opening = (async () => {
      const world = await this.open(row, controller.signal)
      try {
        const signal = AbortSignal.any([controller.signal, world.signal])
        signal.throwIfAborted()
        const target = await world.fs.resolve(world.root, { signal })
        const directory = world.fs.processPath(target)
        if (directory !== world.root || (await world.fs.stat(target, signal))?.type !== 'directory') throw new Error('The verified remote workspace directory is unavailable.')
        signal.throwIfAborted()
        const identity = { ...describe(row), directory, generation: randomUUID() as Identity['generation'] }
        return new WorkspaceSession(Object.freeze(identity), signal, world, target, this.limits, row.preview)
      } catch (err) { await world.close(); throw err }
    })()
    const slot = this.slot = { controller, opening }
    try { return await opening }
    catch (err) { if (this.slot === slot) this.slot = undefined; throw err }
  }

  /** Invalidate every handle synchronously and join teardown before another selection. */
  async disconnect(): Promise<void> {
    const slot = this.slot
    if (!slot) return
    slot.controller.abort(new Error('Workspace disconnected. Reconnect and reopen the item.'))
    slot.closed ??= slot.opening.then(session => session.close(), () => {}) // Failed opening already releases its world.
    try { await slot.closed } finally { if (this.slot === slot) this.slot = undefined }
  }
}

/** File revisions, terminal handles and preview reads close over this single generation. */
export class WorkspaceSession {
  private viewer?: WorkspacePreview
  private closing?: Promise<void>
  private readonly decode = new TextDecoder('utf-8', { fatal: true })
  constructor(readonly identity: Readonly<Identity>, readonly signal: AbortSignal, private readonly world: World, private readonly root: FsTarget, private readonly limits: Limits, private readonly page?: DevelopmentPage) {
    signal.addEventListener('abort', () => { void this.close().catch(() => {}) }, { once: true }) // disconnect() joins the same result.
  }

  /** Release all listeners, provider processes and the master connection, including on abrupt loss. */
  close(): Promise<void> {
    this.closing ??= Promise.allSettled([this.viewer?.close(), this.world.close()]).then(results => {
      const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      if (errors.length) throw new AggregateError(errors, 'Remote cleanup could not be confirmed.')
    })
    return this.closing
  }

  private async checked<T>(operation: Promise<T>): Promise<T> {
    const result = await operation
    this.signal.throwIfAborted()
    return result
  }

  private async resolve(path: string): Promise<FsTarget> {
    this.signal.throwIfAborted()
    if (!path || posix.isAbsolute(path) || path.includes('\u0000')) throw new Error('Use a path relative to the selected directory.')
    const target = await this.checked(this.world.fs.resolve(path, { cwd: this.identity.directory, signal: this.signal }))
    if (!this.world.fs.contains(this.root, target)) throw new Error('This path resolves outside the selected workspace.')
    return target
  }

  /**
   * List direct children whose resolved targets belong to this workspace.
   * @param path - directory relative to the confirmed workspace root.
   * @returns the child names for that directory.
   */
  async list(path: string): Promise<string[]> {
    const target = await this.resolve(path)
    return (await this.checked(this.world.fs.listDir(target, this.signal))).filter(entry => this.world.fs.contains(this.root, entry.target)).map(entry => entry.name)
  }

  /**
   * Open a bounded UTF-8 file for inspection and version-checked replacement.
   * @param path - file relative to the confirmed workspace root.
   * @returns its text and a save operation bound to the observed file version and connection.
   */
  async read(path: string): Promise<{ text: string; save(replacement: string): Promise<void> }> {
    const target = await this.resolve(path)
    const fs = this.world.fs
    const info = await this.checked(fs.stat(target, this.signal))
    if (info?.type !== 'file') throw new Error('Choose a regular text file.')
    const bytes = await this.checked(fs.readBytes(target, this.signal, this.limits.maxFileBytes))
    if (bytes.includes(0)) throw new Error('Choose a UTF-8 text file.')
    const text = this.decode.decode(bytes)
    if ((await this.checked(fs.stat(target, this.signal)))?.version !== info.version) throw new Error('File changed while reading. Open it again.')
    return { text, save: async (replacement: string) => {
      this.signal.throwIfAborted()
      if (replacement.includes('\u0000') || Buffer.byteLength(replacement) > this.limits.maxFileBytes) throw new Error('Replacement exceeds the text file limits.')
      const current = await this.resolve(path)
      if (target.targetKey !== current.targetKey) throw new Error('File target changed. Open it again.')
      await this.checked(fs.writeText(current, replacement, { kind: 'replaceIfVersion', version: info.version }, this.signal, { mode: 'workspace-write', workspaceRoot: this.identity.directory }))
    } }
  }

  /**
   * Request an outline from the remote language server configured for this file.
   * @param path - source file relative to the confirmed workspace root.
   * @returns the language provider's document-symbol result.
   */
  async symbols(path: string): Promise<LspQueryResult> {
    const target = await this.resolve(path)
    return this.checked(this.world.lsp.query({ operation: 'documentSymbol', filePath: this.world.fs.processPath(target), workspaceRoot: this.identity.directory, position: { line: 0, character: 0 } }, this.signal))
  }

  /**
   * Start the remote account's shell in the verified directory for the local operator.
   * @param cols - initial terminal width in columns.
   * @param rows - initial terminal height in rows.
   * @returns a PTY attachment valid for this generation.
   */
  async terminal(cols: number, rows: number): Promise<Pick<SubprocessTerminalHandle, 'output' | 'done' | 'write' | 'resize' | 'terminate'>> {
    this.signal.throwIfAborted()
    const env = await this.checked(this.world.subprocess.terminalEnvironment(this.signal))
    if (env.platform !== 'posix' || !env.defaultShell?.startsWith('/')) throw new Error('Remote account has no absolute POSIX shell.')
    const handle = await this.checked(this.world.subprocess.spawnTerminal({ argv: [env.defaultShell], cwd: this.identity.directory, cols, rows, terminalType: 'xterm-256color', graceMs: this.limits.terminalGraceMs, signal: this.signal }))
    return { output: handle.output, done: handle.done, terminate: () => handle.terminate(),
      write: async (data: string) => { this.signal.throwIfAborted(); await this.checked(handle.write(data)) },
      resize: async (width: number, height: number) => { this.signal.throwIfAborted(); await this.checked(handle.resize(width, height)) },
    }
  }

  /**
   * Preview a workspace HTML file or the configured remote HTTP service.
   * @param path - workspace-relative HTML file, or omit it for the service's home page.
   * @returns a local loopback URL valid until another preview opens or the workspace disconnects.
   */
  async preview(path?: string): Promise<string> {
    this.signal.throwIfAborted()
    let read: () => Promise<string>
    let resource: string
    if (path !== undefined) {
      if (!['.htm', '.html'].includes(posix.extname(path).toLowerCase())) throw new Error('Choose an HTML file in this workspace.')
      read = async () => (await this.read(path)).text
      resource = path
    } else {
      const page = this.page
      if (!page) throw new Error('Choose a workspace HTML file or configure a loopback development server.')
      read = () => readDevelopmentPage(this.world, page, this.limits.maxFileBytes, this.limits.terminalGraceMs, this.signal)
      resource = '127.0.0.1:' + page.port
    }
    await read()
    this.signal.throwIfAborted()
    this.viewer ??= new WorkspacePreview(this.signal)
    const { id, host, directory, generation } = this.identity
    const title = id + '@' + host + ' ' + directory + ' #' + generation.slice(0, 8) + ' · ' + resource
    return this.viewer.show(title, read)
  }
}
