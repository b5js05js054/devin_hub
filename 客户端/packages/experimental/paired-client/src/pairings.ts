/** In-memory owner grants and connection-scoped device permissions. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { Admission, DraftId, PairedPrincipal, PairId, PairStatus, Rights } from './types.ts'

interface Grant {
  readonly id: PairId
  readonly session: SessionId
  expiresAt: number
  timer?: ReturnType<typeof setTimeout>
  invite?: string
  resume?: string
  peer?: PeerScope
  rights: Rights
  draft?: NonNullable<PairStatus['draft']>
}

function secret(): string { return randomBytes(32).toString('base64url') }
function digest(value: string): string { return createHash('sha256').update(value).digest('hex') }

/** Owns one device per shared Session. Credentials never enter Session or browser owner state. */
export class Pairings {
  private readonly grants = new Map<SessionId, Grant>()
  constructor(
    private readonly createPeer: (principal: PairedPrincipal) => PeerScope,
    private readonly changed: (session: SessionId) => void,
  ) {}

  invite(session: SessionId) {
    const previous = this.grants.get(session)
    if (previous) this.drop(previous)
    const value = secret()
    const grant: Grant = { session, id: randomUUID() as PairId, invite: digest(value), expiresAt: 0, rights: { view: false, input: false } }
    this.grants.set(session, grant)
    this.expireAfter(grant, 5 * 60_000)
    this.changed(session)
    return { secret: value }
  }

  private expireAfter(grant: Grant, milliseconds: number): void {
    clearTimeout(grant.timer)
    grant.expiresAt = Date.now() + milliseconds
    grant.timer = setTimeout(() => this.drop(grant), milliseconds)
    grant.timer.unref()
  }

  private drop(grant: Grant): void {
    if (this.grants.get(grant.session) !== grant) return
    this.grants.delete(grant.session)
    clearTimeout(grant.timer)
    if (grant.peer) void grant.peer.dispose()
    this.changed(grant.session)
  }

  private live(grant: Grant): boolean {
    if (Date.now() < grant.expiresAt) return true
    this.drop(grant)
    return false
  }

  revoke(session: SessionId, id: string): boolean {
    const grant = this.grants.get(session)
    if (!grant || grant.id !== id) return false
    this.drop(grant)
    return true
  }

  join(value: string): Admission | undefined { return this.admit('invite', value) }
  resume(value: string): Admission | undefined { return this.admit('resume', value) }

  private admit(kind: 'invite' | 'resume', value: string): Admission | undefined {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(value)) return
    const proof = digest(value)
    for (const grant of this.grants.values()) {
      if (grant[kind] !== proof || grant.peer || !this.live(grant)) continue
      delete grant[kind]
      if (kind === 'invite') this.expireAfter(grant, 30 * 60_000)
      const peer = this.createPeer({ kind: 'paired-browser', device: grant.id })
      const resume = secret()
      grant.resume = digest(resume)
      grant.peer = peer
      this.changed(grant.session)
      return { peer, resume, session: grant.session }
    }
  }

  leave(peer: PeerScope): void {
    const grant = this.current(peer)
    if (!grant) return
    delete grant.peer
    delete grant.draft
    grant.rights = { view: false, input: false }
    void peer.dispose()
    this.changed(grant.session)
  }

  consume(session: SessionId, connection: string, id: string): string | undefined {
    const grant = this.grants.get(session)
    if (!grant?.peer || grant.peer.id !== connection || !this.permits(grant.peer, 'input') || grant.draft?.id !== id) return
    const text = grant.draft.text
    delete grant.draft
    this.changed(session)
    return text
  }

  status(session: SessionId): PairStatus {
    const grant = this.grants.get(session)
    if (!grant || !this.live(grant)) return { phase: 'none', view: false, input: false }
    return { phase: grant.peer ? 'connected' : grant.invite ? 'invited' : 'offline', grant: grant.id, expiresAt: grant.expiresAt,
      ...(grant.peer && { connection: grant.peer.id }), ...(grant.draft && { draft: grant.draft }), ...grant.rights }
  }

  set(session: SessionId, connection: string, view: boolean, input: boolean): boolean {
    const grant = this.grants.get(session)
    if (!grant?.peer || grant.peer.id !== connection || grant.peer.signal.aborted || !this.live(grant)) return false
    grant.rights = { view, input }
    if (!input) delete grant.draft
    this.changed(session)
    return true
  }

  private current(peer: PeerScope): Grant | undefined {
    if (!peer.signal.aborted && peer.principal.kind === 'paired-browser') {
      for (const grant of this.grants.values()) if (grant.peer === peer && this.live(grant)) return grant
    }
  }

  permits(peer: PeerScope, right: keyof Rights): boolean { return this.current(peer)?.rights[right] === true }

  input(peer: PeerScope, text: string): boolean {
    const grant = this.current(peer)
    if (!grant?.rights.input || grant.draft || !text.trim() || Buffer.byteLength(text) > 8192) return false
    grant.draft = { id: randomUUID() as DraftId, text }
    this.changed(grant.session)
    return true
  }

  async close(): Promise<void> {
    const peers = Array.from(this.grants.values(), grant => grant.peer)
    for (const grant of this.grants.values()) clearTimeout(grant.timer)
    this.grants.clear()
    await Promise.all(peers.map(peer => peer?.dispose()))
  }
}
