/** Full retained-file preparation and publication exercise real local modules and fake external operations. */
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { retainDesktopRelease } from '../src/desktop-release-store.ts'
import { createLocalPublisherBackend } from '../src/backend.ts'
import type { DesktopRemoteObject } from '../src/desktop-publish.ts'

it('prepares rc7 retained bytes without credentials and publishes only after revalidation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-publisher-backend-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const artifacts = join(root, 'artifacts')
  await mkdir(artifacts)
  const version = '0.2.2-rc.7'
  const executable = 'fake signed installer bytes'
  const files: Record<string, string> = {
    ['bailan-' + version + '-win-x64.exe']: executable,
    ['bailan-' + version + '-win-x64.exe.blockmap']: 'blockmap',
    'nightly.yml': JSON.stringify({ version, files: [{ url: 'bailan-' + version + '-win-x64.exe', size: Buffer.byteLength(executable), sha512: createHash('sha512').update(executable).digest('base64') }] }),
    'win-x64-release.json': JSON.stringify({ schemaVersion: 1, target: 'win-x64', version, channel: 'nightly', environment: 'test', publicUrl: 'https://updates.example.com/dsh-desk/0123456789abcdef0123456789abcdef/feeds/win-x64/', commit: 'a'.repeat(40), dirty: false }),
  }
  for (const [name, contents] of Object.entries(files)) await writeFile(join(artifacts, name), contents)
  const releasesRoot = join(root, 'releases')
  const directory = await retainDesktopRelease(releasesRoot, {
    repository: 'owner/repo', runId: '100', attempt: '1', commit: 'a'.repeat(40), workflowCommit: 'a'.repeat(40), sourceRef: 'master', channel: 'nightly', runnerName: 'fixture-runner', target: 'win-x64', preset: 'test', productVersion: version, version, testReleaseId: '0123456789abcdef0123456789abcdef', qualification: 'signed',
  }, Object.keys(files).map(name => join(artifacts, name)))
  const configRoot = join(root, 'config')
  await mkdir(join(configRoot, 'publishing'), { recursive: true })
  const credentialsFile = join(root, 'credentials.json')
  await writeFile(join(configRoot, 'publishing', 'test.json'), JSON.stringify({ bucket: 'fixture-1250000000', origin: 'https://updates.example.com', credentialsFile, windows: { certificateThumbprint: 'b'.repeat(40) } }))
  let signatures = 0
  let transports = 0
  const objects = new Map<string, DesktopRemoteObject>()
  const backend = createLocalPublisherBackend({ configRoot, releasesRoot, repository: 'owner/repo', runnerName: 'fixture-runner', actor: 'fixture-operator' }, {
    verifySignatures: async () => { signatures++ },
    transport: () => {
      transports++
      return {
        read: async key => objects.get(key) ?? null,
        put: async (artifact, digest) => { objects.set(artifact.key, { ...digest, ...(artifact.contents === undefined ? {} : { contents: artifact.contents }) }) },
      }
    },
  })
  const prepared = await backend.prepare({ runId: '100', attempt: '1' })
  expect(prepared.identity.version).toBe('0.2.2-rc.7')
  expect(prepared.approval).toMatch(/^[a-f0-9]{64}$/u)
  expect(signatures).toBe(1)
  expect(transports).toBe(0)
  await expect(backend.publish(prepared)).rejects.toThrow(/credentials/u)
  expect(transports).toBe(0)
  await writeFile(credentialsFile, JSON.stringify({ secretId: 'fake-id', secretKey: 'fake-key' }))
  await expect(backend.publish(prepared)).resolves.toEqual({ status: 'complete' })
  expect(objects.size).toBe(3)
  const marker = join(directory, 'bailan-' + version + '-win-x64.exe')
  await writeFile(marker, 'tampered')
  await expect(backend.publish(prepared)).rejects.toThrow(/changed file/u)
  expect(transports).toBe(1)
  expect((await readFile(credentialsFile, 'utf8'))).toContain('fake-key')
}, 45_000)
