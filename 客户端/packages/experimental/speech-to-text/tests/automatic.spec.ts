/** Automatic selection skips unavailable cloud recognition without changing explicit local selections. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import SpeechToText, { SpeechTranscriptionError } from '../src/index.ts'
import type { SpeechPreparationState, SpeechProvider, SpeechProviderId } from '../src/types.ts'

function recognizer(id: string, initial: SpeechPreparationState, languages = ['auto']) {
  let state = initial
  const listeners = new Set<() => void>()
  const value: SpeechProvider = {
    info: { id: id as SpeechProviderId, name: id, location: id === 'cloud' ? 'cloud' : 'host-local', languages },
    preparation: { snapshot: () => state, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
      prepare: () => {}, cancel: async () => {} },
    transcribe: async () => ({ text: id, audioSeconds: 1, inferenceSeconds: 0.1 }),
  }
  return { value, change(next: SpeechPreparationState) { state = next; for (const listener of listeners) listener() } }
}

it('selects ready cloud first, then SenseVoice when cloud is unavailable, without uploading during selection', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'auto', autoOrder: ['cloud', 'sensevoice-local'], language: 'zh' })
  const speech = ctx.get('speechToText')!
  const cloud = recognizer('cloud', { phase: 'failed', message: 'sign-in required' })
  const local = recognizer('sensevoice-local', { phase: 'ready' }, ['auto', 'zh'])
  speech.register(cloud.value); speech.register(local.value)
  expect(speech.snapshot().selection).toMatchObject({ mode: 'auto', providerId: 'sensevoice-local', language: 'zh' })
  expect(await speech.transcribe(speech.resolve({ audio: new Uint8Array([1]) }), new AbortController().signal)).toMatchObject({ text: 'sensevoice-local' })
  cloud.change({ phase: 'ready' })
  expect(speech.resolve({ audio: new Uint8Array([1]) })).toMatchObject({ provider: cloud.value, language: 'auto' })
  expect(speech.resolve({ audio: new Uint8Array([1]), providerId: local.value.info.id })).toMatchObject({ provider: local.value, language: 'zh' })
  cloud.change({ phase: 'failed', message: 'configuration failed' })
  expect(speech.snapshot().selection.providerId).toBe('sensevoice-local')
})

it('requires an automatic order and reserves auto as a selection rather than a provider id', async () => {
  const root = new Context()
  onTestFinished(() => root.fiber.dispose())
  expect(() => new SpeechToText(root, SpeechToText.Config({ defaultProvider: 'auto' }))).toThrow('non-empty autoOrder')
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'local', autoOrder: ['local'] })
  expect(() => ctx.get('speechToText')!.register(recognizer('auto', { phase: 'ready' }).value)).toThrow('reserved')
})

it('prefers a ready recognizer over unprepared providers and joins no work while choosing', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'auto', autoOrder: ['sensevoice-local', 'cloud'] })
  const speech = ctx.get('speechToText')!
  speech.register(recognizer('sensevoice-local', { phase: 'unprepared' }).value)
  speech.register(recognizer('cloud', { phase: 'ready' }).value)
  expect(speech.snapshot().selection.providerId).toBe('cloud')
})

it('falls back only to the ordered local recognizer after a classified cloud failure in automatic mode', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'auto', autoOrder: ['cloud', 'sensevoice-local'], language: 'zh' })
  const speech = ctx.get('speechToText')!
  const cloud = recognizer('cloud', { phase: 'ready' })
  speech.register({ ...cloud.value, transcribe: async () => { throw new SpeechTranscriptionError('service-unavailable', 'offline') } })
  const local = recognizer('sensevoice-local', { phase: 'ready' }, ['auto', 'zh'])
  speech.register(local.value)
  expect(await speech.transcribe(speech.resolve({ audio: new Uint8Array([1]) }), new AbortController().signal)).toMatchObject({ text: 'sensevoice-local' })
  await expect(speech.transcribe(speech.resolve({ audio: new Uint8Array([1]), providerId: cloud.value.info.id, language: 'auto' }), new AbortController().signal))
    .rejects.toMatchObject({ code: 'service-unavailable' })
})

it('does not start fallback after caller cancellation or invalid audio', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'auto', autoOrder: ['cloud', 'sensevoice-local'] })
  const speech = ctx.get('speechToText')!
  const cloud = recognizer('cloud', { phase: 'ready' })
  speech.register({ ...cloud.value, transcribe: async () => { throw new SpeechTranscriptionError('invalid-audio', 'invalid recording') } })
  speech.register(recognizer('sensevoice-local', { phase: 'ready' }).value)
  await expect(speech.transcribe(speech.resolve({ audio: new Uint8Array([1]) }), new AbortController().signal)).rejects.toMatchObject({ code: 'invalid-audio' })
  await expect(speech.transcribe(speech.resolve({ audio: new Uint8Array([1]) }), AbortSignal.abort(new Error('stopped')))).rejects.toThrow('stopped')
})

it('publishes automatic selection while providers have not activated yet', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SpeechToText, { defaultProvider: 'auto', autoOrder: ['cloud', 'sensevoice-local'] })
  expect(ctx.get('speechToText')!.snapshot()).toMatchObject({ providers: [], selection: { mode: 'auto', providerId: 'cloud' } })
})
