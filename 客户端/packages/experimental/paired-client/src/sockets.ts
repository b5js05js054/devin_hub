/** Restricted guest protocol over the product Web listener. */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import { WebSocket, WebSocketServer } from 'ws'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Admission } from './types.ts'
import type { Pairings } from './pairings.ts'
import { visibleLines } from './snapshot.ts'

interface Device {
  readonly socket: WebSocket
  readonly auth: Pick<Admission, 'peer' | 'session'>
  generation: number
  loading: boolean
  scheduled?: ReturnType<typeof setTimeout>
}

function send(socket: WebSocket, frame: object): void {
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > 256 * 1024) { socket.terminate(); return }
  socket.send(JSON.stringify(frame))
}

/** Attaches each verified device to one non-owner Peer with no interaction channel. */
export class GuestSockets {
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 40 * 1024, perMessageDeflate: false })
  private readonly devices = new Map<SessionId, Device>()
  constructor(private readonly ctx: Context, private readonly pairs: Pairings) {}

  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    // The ordinary trust fence accepts an unauthenticated guest as 401 and refuses untrusted authorities as 403.
    const origin = req.headers.origin
    const protocol = this.ctx.webServer.protocol
    const host = req.headers.host
    const local = host !== undefined && /^(?:127\.(?:\d{1,3}\.){2}\d{1,3}|localhost|\[::1\])(?::\d+)?$/iu.test(host)
    if (this.ctx.connection.requestRejection(req) === 403 || req.url?.includes('?') || !host || origin !== protocol + '//' + host
      || (protocol !== 'https:' && !local) || this.server.clients.size >= 64) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    this.server.handleUpgrade(req, socket, head, ws => this.accept(ws))
  }

  private accept(socket: WebSocket): void {
    let active: Device | undefined
    let alive = true
    const deadline = setTimeout(() => socket.close(1008), 8000)
    const heartbeat = setInterval(() => {
      if (!alive) { socket.terminate(); return }
      alive = false
      socket.ping()
      send(socket, { type: 'pulse' })
    }, 10_000)
    socket.on('pong', () => { alive = true })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      clearTimeout(deadline)
      clearInterval(heartbeat)
      if (!active) return
      clearTimeout(active.scheduled)
      if (this.devices.get(active.auth.session) === active) this.devices.delete(active.auth.session)
      this.pairs.leave(active.auth.peer)
    })
    socket.on('message', (data, binary) => {
      if (binary || socket.readyState !== WebSocket.OPEN) { socket.close(1008); return }
      let frame: Record<string, unknown>
      try { frame = JSON.parse(data.toString()) } catch { socket.close(1008); return }
      if (!frame || typeof frame !== 'object') { socket.close(1008); return }
      if (!active) {
        const credential = typeof frame.secret === 'string' ? frame.secret : ''
        const auth = frame.type === 'join' ? this.pairs.join(credential) : frame.type === 'resume' ? this.pairs.resume(credential) : undefined
        if (!auth) { socket.close(4003); return }
        clearTimeout(deadline)
        active = { socket, auth: { peer: auth.peer, session: auth.session }, generation: 0, loading: false }
        this.devices.set(auth.session, active)
        const end = () => socket.close(4003)
        auth.peer.signal.addEventListener('abort', end, { once: true })
        send(socket, { type: 'connected', secret: auth.resume, code: auth.peer.id.slice(0, 8) })
        this.update(auth.session)
        return
      }
      if (frame.type === 'input' && typeof frame.text === 'string' && Object.keys(frame).length === 2) {
        send(socket, { type: 'receipt', accepted: this.pairs.input(active.auth.peer, frame.text) })
      } else {
        send(socket, { type: 'receipt', accepted: false })
      }
    })
  }

  update(session: SessionId): void {
    const device = this.devices.get(session)
    if (!device) return
    const status = this.pairs.status(session)
    if (status.connection !== device.auth.peer.id) { device.socket.close(4003); return }
    send(device.socket, { type: 'rights', view: status.view, input: status.input, pending: Boolean(status.draft) })
    this.refresh(session)
  }

  refresh(session: SessionId): void {
    const device = this.devices.get(session)
    if (!device) return
    device.generation++
    if (device.scheduled || device.loading || !this.pairs.permits(device.auth.peer, 'view')) return
    device.scheduled = setTimeout(() => {
      delete device.scheduled
      void this.publish(device)
    }, 40)
  }

  private async publish(device: Device): Promise<void> {
    const { peer, session } = device.auth
    if (!this.pairs.permits(peer, 'view')) return
    const generation = device.generation
    device.loading = true
    try {
      const cut = await this.ctx.sessionQuery.readSurface(session)
      if (this.devices.get(session) !== device || device.generation !== generation || !this.pairs.permits(peer, 'view')) return
      if (cut.session.id !== session || cut.session.origin === 'subagent') { device.socket.close(4003); return }
      send(device.socket, { type: 'snapshot', lines: visibleLines(cut) })
    } catch {
      // Discard already-delivered content when the authoritative surface cannot be read.
      send(device.socket, { type: 'unavailable' })
    } finally {
      device.loading = false
      if (this.devices.get(session) === device && generation !== device.generation) this.refresh(session)
    }
  }

  close(): void {
    for (const device of this.devices.values()) clearTimeout(device.scheduled)
    this.devices.clear()
    for (const socket of this.server.clients) socket.terminate()
    this.server.close()
  }
}
