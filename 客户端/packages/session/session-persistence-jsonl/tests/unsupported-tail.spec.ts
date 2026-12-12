/** Complete unsupported records must not disappear during interrupted-tail recovery. */

import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  SessionFormatUnsupportedError, SessionPersistenceCorruptionError, type SessionAccess,
} from '@deepseek-ai/dsh-session-persistence'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { generationLogPath, type JsonlCompression } from '../src/format.ts'
import { compressZstdFrame, decompressZstdFrame, decompressZstdPrefix, scanZstdFrames } from '../src/zstd.ts'

const id = SessionId('compat-tail')
const header = { type: 'session', version: 4, id, createdAt: 1, isSeeded: false, delegationDepth: 0 }
const headerLine = JSON.stringify(header) + '\n'
const badLine = '{not-json\n'
const required = { type: 'future/required', seq: 0, time: 2, data: {} }
const ignorable = { type: 'future/ignorable', seq: 0, time: 2, ignorable: true, data: { version: 99 } }
const futureCatalog = {
  type: 'subagent/catalog', seq: 0, time: 2,
  data: {
    version: 99, childId: 'future-child', childCreatedAt: 2, mode: 'continuable',
    label: 'future child', name: 'future-child',
  },
}
const accesses = ['read', 'write'] as const
const modes = (['none', 'zstd'] as const).flatMap(compression =>
  accesses.map(access => ({ compression, access })),
)
const features = [
  { feature: 'unknown required event', row: required, kind: 'required' },
  { feature: 'future catalog payload v99', row: futureCatalog, kind: 'catalog' },
] as const

type Encoding =
  | { readonly compression: JsonlCompression; readonly tail: 'complete' }
  | { readonly compression: 'zstd'; readonly tail: 'torn' }
type RefusalKind = 'required' | 'catalog'
type OpenObservation =
  | { readonly status: 'opened'; readonly access: SessionAccess }
  | { readonly status: 'refused'; readonly access: SessionAccess; readonly error: unknown }

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  try {
    for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  } finally {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  }
})

async function encode(encoding: Encoding, body: string): Promise<Buffer> {
  if (encoding.compression === 'none') return Buffer.from(headerLine + body)
  const first = await compressZstdFrame(headerLine)
  const complete = await compressZstdFrame(body)
  expect(await decompressZstdFrame(first)).toEqual(Buffer.from(headerLine))
  expect(await decompressZstdFrame(complete)).toEqual(Buffer.from(body))
  const last = encoding.tail === 'complete' ? complete : complete.subarray(0, -1)
  const bytes = Buffer.concat([first, last])
  if (encoding.tail === 'torn') {
    expect(scanZstdFrames(bytes), 'fixture must have exactly one complete header frame and a torn final frame')
      .toEqual({ frames: [{ start: 0, end: first.length }], tornStart: first.length })
    await expect(decompressZstdPrefix(last), 'fixture must expose every bad/future line including its final newline')
      .resolves.toEqual(Buffer.from(body))
  } else {
    expect(scanZstdFrames(bytes)).toEqual({
      frames: [{ start: 0, end: first.length }, { start: first.length, end: bytes.length }],
    })
  }
  return bytes
}

async function stored(encoding: Encoding, body: string) {
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-unsupported-tail-'))
  roots.push(temporary)
  const root = await realpath(temporary)
  const path = generationLogPath(root, undefined, id, 4, encoding.compression)
  const bytes = await encode(encoding, body)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes, { flag: 'wx' })
  // Include the persistent POSIX lease file in the baseline instead of excluding directory entries.
  await writeFile(join(dirname(path), 'session.lock'), '', { flag: 'wx' })
  const sourceStat = await stat(path, { bigint: true })
  const entries = (await readdir(root, { recursive: true })).sort()
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: encoding.compression })
  return { ctx, root, path, bytes, sourceStat, entries }
}

type Fixture = Awaited<ReturnType<typeof stored>>

async function expectUnchanged(fixture: Fixture): Promise<void> {
  expect(await readFile(fixture.path), 'open must leave all source bytes untouched').toEqual(fixture.bytes)
  expect(await stat(fixture.path, { bigint: true })).toMatchObject({
    dev: fixture.sourceStat.dev, ino: fixture.sourceStat.ino, size: fixture.sourceStat.size,
  })
  expect((await readdir(fixture.root, { recursive: true })).sort(), 'open must not publish repair or successor files')
    .toEqual(fixture.entries)
}

async function observeOpen(fixture: Fixture, access: SessionAccess): Promise<OpenObservation> {
  return fixture.ctx.sessionPersistence.open(id, access).then(async (handle): Promise<OpenObservation> => {
    await handle.close()
    return { status: 'opened', access }
  }, (error: unknown): OpenObservation => ({ status: 'refused', access, error }))
}

async function observeOpens(fixture: Fixture, requested: readonly SessionAccess[]): Promise<OpenObservation[]> {
  const settled = await Promise.allSettled(requested.map(access => observeOpen(fixture, access)))
  await expectUnchanged(fixture)
  return settled.map((result) => {
    if (result.status === 'rejected') throw result.reason
    return result.value
  })
}

function expectRefusal(
  observation: OpenObservation, fixture: Fixture, kind: RefusalKind, allowCompleteFrameCorruption = false,
): void {
  expect(observation.status, `${observation.access} open must refuse before returning a handle`).toBe('refused')
  if (observation.status !== 'refused') return
  const error = observation.error
  expect(error).toBeInstanceOf(Error)
  if (!(error instanceof Error)) return
  expect(error.message).toContain(`(raw log: ${fixture.path})`)
  if (allowCompleteFrameCorruption && error instanceof SessionPersistenceCorruptionError
    && error.message.includes('complete frame contains a torn JSONL record')) {
    // Complete-frame corruption is safe refusal, not evidence of unknown-event admission.
    return
  }
  if (kind === 'required') {
    expect(error).toBeInstanceOf(SessionFormatUnsupportedError)
    expect(error.message).toContain('future/required')
    if (error instanceof SessionFormatUnsupportedError) {
      expect(error.location).toEqual({ kind: 'jsonl', path: fixture.path })
    }
  } else {
    expect(error instanceof SessionFormatUnsupportedError || error instanceof SessionPersistenceCorruptionError).toBe(true)
    expect(error.message).toContain('subagent/catalog')
  }
}

describe('required event after a malformed complete JSONL line', () => {
  it.each(modes)('refuses before exposing a handle ($compression, $access)', async ({ compression, access }) => {
    const fixture = await stored({ compression, tail: 'complete' }, badLine + JSON.stringify(required) + '\n')
    const [observation] = await observeOpens(fixture, [access])
    expect(observation).toBeDefined()
    if (observation !== undefined) expectRefusal(observation, fixture, 'required', compression === 'zstd')
  })
})

describe.each(modes)('complete-line admission controls ($compression, $access)', ({ compression, access }) => {
  it('refuses an unknown required event without a preceding malformed line', async () => {
    const fixture = await stored({ compression, tail: 'complete' }, JSON.stringify(required) + '\n')
    const [observation] = await observeOpens(fixture, [access])
    expect(observation).toBeDefined()
    if (observation !== undefined) expectRefusal(observation, fixture, 'required')
  })

  it('retains an unknown ignorable event without changing its source', async () => {
    const fixture = await stored({ compression, tail: 'complete' }, JSON.stringify(ignorable) + '\n')
    try {
      const handle = await fixture.ctx.sessionPersistence.open(id, access)
      try {
        expect((await handle.read()).events).toEqual([ignorable])
      } finally {
        await handle.close()
      }
    } finally {
      await expectUnchanged(fixture)
    }
  })

  it('refuses a catalog payload newer than supported payloads v3 and v4', async () => {
    const fixture = await stored({ compression, tail: 'complete' }, JSON.stringify(futureCatalog) + '\n')
    const [observation] = await observeOpens(fixture, [access])
    expect(observation).toBeDefined()
    if (observation !== undefined) expectRefusal(observation, fixture, 'catalog')
  })

  it('refuses that future catalog payload even after a malformed complete line', async () => {
    const fixture = await stored({ compression, tail: 'complete' }, badLine + JSON.stringify(futureCatalog) + '\n')
    const [observation] = await observeOpens(fixture, [access])
    expect(observation).toBeDefined()
    if (observation !== undefined) expectRefusal(observation, fixture, 'catalog', compression === 'zstd')
  })
})

describe.each(accesses)('unsupported records recovered from a torn final Zstandard frame (%s)', (access) => {
  it.each(features)('refuses $feature after a malformed complete line', async ({ row, kind }) => {
    const fixture = await stored({ compression: 'zstd', tail: 'torn' }, badLine + JSON.stringify(row) + '\n')
    const [observation] = await observeOpens(fixture, [access])
    expect(observation).toBeDefined()
    if (observation !== undefined) expectRefusal(observation, fixture, kind)
  })
})

const concurrentEncodings = [
  { compression: 'none', tail: 'complete' },
  { compression: 'zstd', tail: 'torn' },
] as const satisfies readonly Encoding[]

describe('concurrent read and write admission', () => {
  it.each(concurrentEncodings)('both refuse without repair ($compression, $tail)', async (encoding) => {
    const fixture = await stored(encoding, badLine + JSON.stringify(required) + '\n')
    const observations = await observeOpens(fixture, accesses)
    expect(observations).toHaveLength(2)
    for (const observation of observations) expectRefusal(observation, fixture, 'required')
  })
})
