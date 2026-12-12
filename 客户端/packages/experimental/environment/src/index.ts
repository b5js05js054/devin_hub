/** Optional execution host registry; providers retain execution and sandbox ownership. */
import { isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import type { ShellExecutor } from '@deepseek-ai/dsh-shell'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { EnvironmentId, EnvironmentInfo } from './types.ts'

export type * from './types.ts'

/** Paired capabilities of one connected execution host. */
export interface EnvironmentWorld {
  readonly fs: FileSystem
  /** Configured absolute default directory; absent means the Session directory on the local host. */
  readonly cwd?: string
  /** Optional executor explicitly paired with this filesystem; consumers never substitute the Host executor. */
  readonly shell?: ShellExecutor
  /**
   * Resolve and validate a directory on this host without changing any Session.
   * @param path - absolute directory or path relative to cwd.
   * @param cwd - base directory on this host.
   * @param signal - cancellation before the validated result.
   * @returns canonical directory in this host's execution world.
   */
  directory(path: string, cwd: string, signal: AbortSignal): Promise<string>
}

/** One configured local execution host. */
export interface LocalEnvironmentConfig {
  readonly id: string
  readonly label: string
  readonly kind: 'local'
  readonly cwd: string
}

/** Optional configured hosts; registration never opens an SSH connection. */
export interface Config { hosts?: LocalEnvironmentConfig[] }

/** Machine-routable registry and directory failures; no mutation has been attempted. */
export class EnvironmentError extends HarnessError {
  constructor(code: 'ENVIRONMENT_UNAVAILABLE' | 'ENVIRONMENT_DIRECTORY_INVALID', message: string) {
    super(message, code)
    this.name = 'EnvironmentError'
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { environments: EnvironmentRegistry }
}

interface Registration {
  readonly info: EnvironmentInfo
  readonly open: (signal: AbortSignal) => Promise<EnvironmentWorld>
}

/** Owns explicitly registered local and SSH execution hosts. */
export class EnvironmentRegistry extends Service {
  static inject = ['fs', 'subprocess', 'sandbox', 'sandboxPolicy']
  static Config: schema<Config> = schema.object({
    hosts: schema.array(schema.object({
      id: schema.string().required(), label: schema.string().required(),
      kind: schema.const('local').required(), cwd: schema.string().required(),
    })).default([]),
  })

  private readonly registrations = new Map<EnvironmentId, Registration>()
  private readonly lifetime = new AbortController()

  constructor(ctx: Context, config: Config) {
    super(ctx, 'environments')
    const fs = ctx.fs
    const shell = ctx.get('shell')
    const world: EnvironmentWorld = {
      fs, ...shell === undefined ? {} : { shell },
      async directory(path, cwd, signal) {
        signal.throwIfAborted()
        if (path.trim().length === 0) throw new EnvironmentError('ENVIRONMENT_DIRECTORY_INVALID', 'Directory must not be empty.')
        const target = await fs.resolve(path, { cwd, signal })
        const info = await fs.stat(target, signal)
        signal.throwIfAborted()
        if (info?.type !== 'directory') {
          throw new EnvironmentError('ENVIRONMENT_DIRECTORY_INVALID', `Directory does not exist on this host: ${JSON.stringify(path)}`)
        }
        return fs.processPath(target)
      },
    }
    this.register({ id: this.id('local'), label: 'Local', kind: 'local' }, () => Promise.resolve(world))
    for (const host of config.hosts ?? []) {
      if (host.label.trim().length === 0 || !isAbsolute(host.cwd)) throw new TypeError('Environment label must not be empty and its directory must be absolute.')
      const configured: EnvironmentWorld = { ...world, cwd: host.cwd }
      this.register({ id: this.id(host.id), label: host.label, kind: 'local' }, () => Promise.resolve(configured))
    }
    ctx.effect(() => () => { this.lifetime.abort(new Error('Environment registry disposed')) }, 'environment.lifetime')
  }

  /**
   * Validate a provider identifier independently of connection details.
   * @param value - nonempty provider identifier, without whitespace or separators.
   * @returns branded identity.
   */
  id(value: string): EnvironmentId {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u.test(value)) throw new TypeError('Environment id must contain only letters, digits, dots, underscores or hyphens.')
    return value as EnvironmentId
  }

  /** @returns a fresh metadata snapshot in registration order, without provider objects. */
  list(): readonly EnvironmentInfo[] { return [...this.registrations.values()].map(({ info }) => ({ ...info })) }

  /**
   * Open the currently registered provider; removed identities never fall back to local.
   * @param id - registered host identity.
   * @param signal - cancellation of opening.
   * @returns paired execution host capabilities.
   */
  async open(id: EnvironmentId, signal: AbortSignal): Promise<EnvironmentWorld> {
    return this.capture(id, signal)()
  }

  /**
   * Capture the exact registration without opening it; missing or replaced providers reject when invoked.
   * @param id - selected host identity.
   * @param signal - cancellation before and during provider opening.
   * @returns a lazy opener that refuses removal or replacement before and during opening.
   */
  capture(id: EnvironmentId, signal: AbortSignal): () => Promise<EnvironmentWorld> {
    const registration = this.registrations.get(id)
    const control = AbortSignal.any([signal, this.lifetime.signal])
    return async () => {
      control.throwIfAborted()
      if (registration === undefined || this.registrations.get(id) !== registration) {
        throw new EnvironmentError('ENVIRONMENT_UNAVAILABLE', `Execution host ${JSON.stringify(id)} is unavailable or was replaced.`)
      }
      const world = await registration.open(control)
      control.throwIfAborted()
      if (this.registrations.get(id) !== registration) {
        throw new EnvironmentError('ENVIRONMENT_UNAVAILABLE', `Execution host ${JSON.stringify(id)} was removed or replaced while opening.`)
      }
      return world
    }
  }

  /**
   * Register a provider in the calling effect scope; duplicates fail without replacing the existing host.
   * @param info - public host metadata.
   * @param open - provider that opens only when the host is selected.
   * @returns idempotent unregister callback.
   */
  register(info: EnvironmentInfo, open: (signal: AbortSignal) => Promise<EnvironmentWorld>): () => void {
    this.lifetime.signal.throwIfAborted()
    this.id(info.id)
    if (this.registrations.has(info.id)) throw new TypeError(`Execution host ${JSON.stringify(info.id)} is already registered.`)
    const registration = { info: Object.freeze({ ...info }), open }
    const dispose = this.ctx.effect(() => {
      this.registrations.set(info.id, registration)
      return () => { if (this.registrations.get(info.id) === registration) this.registrations.delete(info.id) }
    }, 'environment.registration')
    return () => { void dispose() }
  }
}

export default EnvironmentRegistry
