/** Actual Loader, Gateway permissions, cloud provider and browser pacing with fake HTTP and audio only. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Typert from '@deepseek-ai/dsh-typert-registry'
import Access from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import type { AudioFrame, ReadingPlan } from '../src/types.ts'
import { Session, SessionStore, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Auth from '@deepseek-ai/dsh-deepseek-auth'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import TextToSpeech from '@deepseek-ai/dsh-experimental-text-to-speech'
import * as Cloud from '@deepseek-ai/dsh-experimental-text-to-speech-deepseek'
import { Reader, type PcmPlayer } from '@deepseek-ai/dsh-experimental-client-ui-read-aloud/src/client/reader.ts'
import { afterEach, expect, it, vi } from 'vitest'
import ReadAloud from '../src/index.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** A non-owner with no synthesis grant. */
    'read-aloud-guest': { readonly kind: 'read-aloud-guest' }
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('plans without billing, denies non-owners, synthesizes only near playback end and never after stop', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-read-aloud-loader-'))
  const ctx = new Context()
  const requests: string[] = []
  const session = Session.create(SessionId('stored'))
  const events: SessionEvent[] = []
  events.push(session.append('turn/start', { turn: 1 }))
  events.push(session.append('step/start', { turn: 1, step: 1 }))
  events.push(session.append('assistant/message', { turn: 1, step: 1, stream: [], message: {
    id: 'reply' as MessageId, role: 'assistant', content: [{ type: 'text', text: '第一段话完整读完以后才需要下一段。'.repeat(8) }],
    source: { kind: 'model', provider: 'fixture', model: 'fixture' },
  } }, { surfaceOp: 'append' }))
  events.push(session.append('step/end', { turn: 1, step: 1 }))
  events.push(session.append('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe('https://speech.invalid/v1/tools/tts')
    requests.push(String(init.body))
    return new Response(new Uint8Array(24_000 * 2 * 10), { headers: { 'content-type': 'audio/pcm' } })
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  try {
    const config = join(dir, 'cordis.yml')
    const yaml = await readFile(new URL('./fixtures/cordis.yml', import.meta.url), 'utf8')
    await writeFile(config, yaml.replace('./sessions', JSON.stringify(join(dir, 'sessions')))
      .replace('./credentials.yaml', JSON.stringify(join(dir, 'credentials.yaml'))))
    await ctx.plugin(Loader)
    Object.assign(ctx.loader.builtins, { include: Include, typert: Typert, access: Access, gateway: Gateway,
      'text-to-speech': TextToSpeech, 'text-to-speech-deepseek': Cloud, 'read-aloud': ReadAloud,
      sessions: SessionStore, persistence: Persistence, credentials: Credentials, auth: Auth,
    })
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    const key = credentialRef('DSH_SPEECH_TEST_KEY')
    await ctx.get('credentials')!.set(key, 'test-only')
    ctx.get('deepseekAuth')!.connect('api-key', 'fixture', () => ({ baseURL: 'https://speech.invalid', reference: key }))
    await using stored = await ctx.get('sessionPersistence')!.create(session.header)
    await stored.append(events)
    await stored.flush()
    await stored.close()
    const gateway = ctx.get('typertGateway')!
    const owner = new Peer(ctx, { principal: { kind: 'owner' } })
    const guest = new Peer(ctx, { principal: { kind: 'read-aloud-guest' } })
    const target = { sessionId: session.id, messageId: 'reply' as MessageId }
    await expect(gateway.invoke({ peer: guest, namespace: 'readAloud', method: 'plan', args: { target } }))
      .rejects.toMatchObject({ code: 'remote-access/denied' })
    expect(requests).toEqual([])
    const plan = await gateway.invoke({ peer: owner, namespace: 'readAloud', method: 'plan', args: { target } }) as ReadingPlan
    expect(plan.segments.length).toBeGreaterThan(1)
    expect(requests).toEqual([])
    const voice = ctx.get('textToSpeech')!.snapshot().providers[0]!
    expect(voice.voices).toEqual(['stella', 'tide'])
    vi.useFakeTimers()
    let until = 0, closed = false
    const player: PcmPlayer = { enqueue: (bytes, rate) => { until = Math.max(until, Date.now()) + bytes.length / 2 / rate * 1000 },
      bufferedSeconds: () => Math.max(0, until - Date.now()) / 1000, close: () => { closed = true } }
    const firstSegment = Promise.withResolvers<void>()
    const reader = new Reader({ createPlayer: () => player, plan: async () => plan,
      synthesize: (request, signal) => ({ async* [Symbol.asyncIterator]() {
        try {
          const stream = await gateway.stream({ peer: owner, namespace: 'readAloud', method: 'synthesize', args: { request }, signal })
          for await (const frame of stream) yield frame as AudioFrame
          firstSegment.resolve()
        } catch (error) {
          firstSegment.reject(error)
          throw error
        }
      } }), sample: () => ({ async* [Symbol.asyncIterator]() {} }),
    })
    reader.toggle(target)
    // The real stored-message read must settle before advancing the fake playback clock.
    await firstSegment.promise
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(8000)
    expect(requests).toHaveLength(1)
    reader.toggle(target)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(requests).toHaveLength(1)
    expect(closed).toBe(true)
    expect(reader.state.getSnapshot().reading).toBeNull()
    reader.dispose()
    vi.useRealTimers()
    const provider = [...ctx.loader.entries()].find(row => row.options.id === 'tts-provider')!
    await provider.fiber!.dispose()
    expect(ctx.get('textToSpeech')!.snapshot().providers).toEqual([])
    expect(requests).toHaveLength(1)
  } finally {
    vi.useRealTimers()
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
