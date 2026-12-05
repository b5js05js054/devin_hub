/** Owner controls and a session-scoped draft receiver for the connection granted input. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PairStatus } from '../types.ts'
import { PairButton } from './owner.tsx'
import { en, zh, type PairKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'paired-client': PairKey }
  interface ResourceProtocolMap { 'paired-client': PairStatus | null }
}

export const inject = ['slots', 'locale', 'resources', 'sessions', 'conversation']

async function post<T>(session: SessionId, fields: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(new URL('api/paired-client', document.baseURI), {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ session, ...fields }), ...(signal && { signal }),
  })
  if (!response.ok) throw new Error('paired-client/' + response.status)
  return await response.json() as T
}

function nextRead(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return }
    const timer = setTimeout(done, 750)
    function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * Register the optional header button and its owner status query.
 * @param ctx - Web client plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('paired-client', { en, zh }), 'paired-client: dictionaries')
  const receivers = new Map<SessionId, { connection: string; life: AbortController; reviewed?: string; applied?: string }>()
  const addressOf = (session: SessionId) => 'dsh-resource://paired-client/' + encodeURIComponent(session)
  function stop(session: SessionId) {
    const receiver = receivers.get(session)
    receivers.delete(session)
    receiver?.life.abort()
  }
  ctx.effect(() => () => { for (const session of receivers.keys()) stop(session) }, 'paired-client: draft receivers')
  function receive(session: SessionId, connection: string) {
    if (receivers.get(session)?.connection === connection) return
    stop(session)
    const life = new AbortController()
    receivers.set(session, { connection, life })
    ctx.resources.pin(addressOf(session), life.signal)
  }
  async function adopt(session: SessionId, status: PairStatus, signal: AbortSignal) {
    const receiver = receivers.get(session)
    if (!receiver) return
    if (!status.input || status.connection !== receiver.connection) { stop(session); return }
    const draft = status.draft
    if (!draft || receiver.reviewed === draft.id) return
    const binding = ctx.sessions.binding(session)
    if (!binding) return
    if (receiver.applied !== draft.id) {
      const result = ctx.conversation.input.requestDraftInitialization(binding, { prompt: draft.text })
      if (result !== 'applied') { receiver.reviewed = draft.id; return }
      receiver.applied = draft.id
    }
    // The idempotent local adoption precedes acknowledging this exact pending item.
    await post(session, { op: 'take', connection: status.connection, id: draft.id }, signal)
  }
  ctx.resources.register({ protocol: 'paired-client', async *open(address, { signal }) {
    const session = decodeURIComponent(new URL(address).pathname.slice(1)) as SessionId
    let last: string | undefined
    while (!signal.aborted) {
      let value: PairStatus | null
      try {
        value = await post<PairStatus>(session, { op: 'status' }, signal)
        if (!signal.aborted && address === addressOf(session)) await adopt(session, value, signal)
      } catch { value = null }
      if (signal.aborted) return
      const encoded = JSON.stringify(value)
      if (encoded !== last) { last = encoded; yield { ok: true, value } }
      await nextRead(signal)
    }
  } })
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'paired-client', order: 9, locale: 'paired-client', inject: session => ({
      address: addressOf(session),
      invite: () => post<{ secret: string }>(session, { op: 'invite' }),
      right: async (connection: string, right: 'view' | 'input', value: boolean) => {
        await post(session, { op: 'right', connection, right, value })
        if (right === 'input') { if (value) receive(session, connection); else stop(session) }
      },
      revoke: async (grant: string) => { await post(session, { op: 'revoke', grant }); stop(session) },
      take: (connection: string, id: string) => post<{ text: string }>(session, { op: 'take', connection, id }),
    }),
  }, PairButton))
}
