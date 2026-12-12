/** Generic Desktop controls over private process IPC; optional plugins own capability validation and native connections. */
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'

/** Process control descriptors; frames and native handles never enter this transport. */
export type DesktopTextureRequest = { op: 'capabilities' } | { op: 'adapter-luid'; timeoutMs: number }

/** App-owned carrier available without loading an optional preview provider. */
export interface DesktopTextureTransport {
  /** @param request - Control operation, not a native frame.
   * @param timeoutMs - Deadline for this request only.
   * @returns Untrusted Main result; the consuming plugin validates its own capability fields. */
  request(request: DesktopTextureRequest, timeoutMs: number): Promise<unknown>
  /** @param listener - Called once when the process connection or owning scope ends, immediately if already closed.
   * @returns Disposer for this listener only; it does not close the carrier. */
  onDisconnect(listener: () => void): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    desktopTextureTransport: {
      request(request: { op: 'capabilities' } | { op: 'adapter-luid'; timeoutMs: number }, timeoutMs: number): Promise<unknown>
      onDisconnect(listener: () => void): () => void
    }
    desktopFrameReceiver: { readonly path: string }
  }
}

/** The private process endpoint, narrowed for deterministic transport tests. */
export interface DesktopTextureIpc {
  readonly connected: boolean
  send?: (message: object, callback: (error: Error | null) => void) => unknown
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'disconnect', listener: () => void): unknown
  off(event: 'message', listener: (message: unknown) => void): unknown
  off(event: 'disconnect', listener: () => void): unknown
}

/**
 * Parse shell-owned options separately from the unchanged positional launch values.
 * @param args - Host arguments after the executable and entrypoint.
 * @returns Existing positional values plus an optional absolute receiver path; malformed options reject before boot.
 */
export function parseDesktopHostArguments(args: string[]): { positionals: string[]; frameReceiverPath?: string } {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { 'frame-receiver-path': { type: 'string' } } })
  const frameReceiverPath = values['frame-receiver-path']
  if (frameReceiverPath !== undefined && !isAbsolute(frameReceiverPath)) throw new Error('--frame-receiver-path must be absolute')
  return { positionals, ...frameReceiverPath === undefined ? {} : { frameReceiverPath } }
}

/**
 * Provide only the generic private carrier; no experimental service or native addon is imported.
 * @param ctx - Host scope that owns process listeners and pending requests.
 * @param receiverPath - Optional absolute receiver path; omission leaves the receiver unavailable.
 * @param ipc - Private process connection, or an external process substitute in tests.
 */
export function installDesktopTextureTransport(ctx: Context, receiverPath?: string, ipc: DesktopTextureIpc = process): void {
  if (receiverPath !== undefined && !isAbsolute(receiverPath)) throw new Error('desktop frame receiver path must be absolute')
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const listeners = new Set<() => void>()
  let closed = false
  let nextId = 1
  const close = (error = new Error('Desktop shared textures disconnected')): void => {
    if (closed) return
    closed = true
    for (const request of pending.values()) request.reject(error)
    pending.clear()
    for (const listener of listeners) {
      try { listener() } catch (listenerError) { ctx.logger.warn(listenerError) }
    }
    listeners.clear()
  }
  const receive = (message: unknown): void => {
    if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'shared-texture' || closed) return
    if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId) || message.requestId < 1
      || (Object.hasOwn(message, 'value') === Object.hasOwn(message, 'error'))
      || ('error' in message && typeof message.error !== 'string')) {
      close(new Error('Invalid Desktop shared-texture reply'))
      return
    }
    const request = pending.get(message.requestId)
    if (request === undefined) return
    pending.delete(message.requestId)
    if ('error' in message) request.reject(new Error(String(message.error)))
    else if ('value' in message) request.resolve(message.value)
  }
  const disconnect = (): void => { close() }
  const transport: DesktopTextureTransport = {
    async request(request, timeoutMs) {
      const send = ipc.send?.bind(ipc)
      if (closed || !ipc.connected || send === undefined) { close(); throw new Error('Desktop shared textures disconnected') }
      const requestId = nextId++
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await new Promise<unknown>((resolve, reject) => {
          pending.set(requestId, { resolve, reject })
          timer = setTimeout(() => { reject(new Error('Desktop shared-texture request timed out')) }, timeoutMs)
          timer.unref()
          send({ type: 'shared-texture', requestId, request }, (error) => { if (error !== null) reject(error) })
        })
      } finally {
        clearTimeout(timer)
        pending.delete(requestId)
      }
    },
    onDisconnect(listener) {
      if (closed) { listener(); return () => {} }
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  ctx.effect(() => {
    ipc.on('message', receive)
    ipc.on('disconnect', disconnect)
    return () => {
      ipc.off('message', receive)
      ipc.off('disconnect', disconnect)
      close()
    }
  })
  ctx.provide('desktopTextureTransport', transport)
  if (receiverPath !== undefined) ctx.provide('desktopFrameReceiver', { path: receiverPath })
}
