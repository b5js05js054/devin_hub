/** Kernel-owned Session write leases shared with JSONL's session.lock coordinate. @module */
import { createHash } from 'node:crypto'
import { mkdir, open, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tryLockExclusive } from '@deepseek-ai/node-addon-system/flock'
import { SessionAlreadyOwnedError } from '@deepseek-ai/dsh-session-persistence'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** Exclusive writer ownership; process death releases the kernel resource. */
export class SessionWriteLease {
  private released = false
  private constructor(private readonly releaseResource: () => Promise<void>) {}

  /**
   * Claim the same Session lock used by JSONL, without an expiring lease.
   * @param directory - Session artifact directory.
   * @param id - identity used for contention errors.
   * @returns ownership released only by close or process death.
   */
  static async acquire(directory: string, id: SessionId): Promise<SessionWriteLease> {
    const path = join(directory, 'session.lock')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (process.platform === 'win32') {
      const koffi = (await import('koffi')).default
      const kernel = koffi.load('kernel32.dll')
      const create = kernel.func('__stdcall', 'CreateSemaphoreW', 'intptr', ['void*', 'int', 'int', 'str16']) as (security: null, initial: number, maximum: number, name: string) => number
      const wait = kernel.func('__stdcall', 'WaitForSingleObject', 'uint', ['intptr', 'uint']) as (handle: number, timeout: number) => number
      const release = kernel.func('__stdcall', 'ReleaseSemaphore', 'int', ['intptr', 'int', 'void*']) as (handle: number, count: number, previous: null) => number
      const close = kernel.func('__stdcall', 'CloseHandle', 'int', ['intptr']) as (handle: number) => number
      const key = `Local\\dsh-session-lock-${createHash('sha256').update(resolve(path).toLowerCase()).digest('hex')}`
      const handle = create(null, 1, 1, key)
      if (handle === 0) throw new Error(`Cannot create kernel write lock for session "${id}"`)
      const state = wait(handle, 0)
      if (state !== 0) {
        close(handle)
        if (state === 258) throw new SessionAlreadyOwnedError(id)
        throw new Error(`Cannot acquire kernel write lock for session "${id}": ${state}`)
      }
      return new SessionWriteLease(async () => {
        const released = release(handle, 1, null)
        const closed = close(handle)
        if (released === 0 || closed === 0) throw new Error(`Cannot release kernel write lock for session "${id}"`)
      })
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = await open(path, 'a', 0o600)
      try {
        try { await tryLockExclusive(file.fd) } catch (error: unknown) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === 'EAGAIN' || code === 'EWOULDBLOCK') throw new SessionAlreadyOwnedError(id)
          throw error
        }
        const held = await file.stat({ bigint: true })
        const current = await stat(path, { bigint: true }).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
          throw error
        })
        if (current !== undefined && held.dev === current.dev && held.ino === current.ino) {
          return new SessionWriteLease(() => file.close())
        }
      } catch (error: unknown) { await file.close(); throw error }
      await file.close()
    }
    throw new SessionAlreadyOwnedError(id)
  }

  /** Release ownership once; stable POSIX lock files are not removed. */
  async release(): Promise<void> {
    if (this.released) return
    this.released = true
    await this.releaseResource()
  }
}
