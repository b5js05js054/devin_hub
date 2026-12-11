import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { smokePrimaryRuntime } from './prepare.ts'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
const fixtures: string[] = []

afterEach(async () => {
  vi.mocked(execFileSync).mockReset()
  for (const root of fixtures.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

async function runtime(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'primary-smoke-budget-'))
  fixtures.push(root)
  await writeFile(join(root, 'runtime.json'), JSON.stringify({
    desktopVersion: '1', platform: process.platform, arch: process.arch, python: '3.12.14', pythonPackages: { numpy: '2.3.5' },
  }))
  if (process.platform !== 'win32') {
    const bin = join(root, 'dependencies/python/bin')
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'python3.12'), '')
    for (const alias of ['python', 'python3']) await symlink('python3.12', join(bin, alias))
  }
  return root
}

it('gives the complete Python smoke an explicit budget above the venv bootstrap limit', async () => {
  const root = await runtime()
  smokePrimaryRuntime(root, {})
  const office = vi.mocked(execFileSync).mock.calls.find(call => call[1]?.some(arg => arg.endsWith('smoke.py')))
  expect(office?.[1]?.at(-1)).toBe('600000')
  expect(office?.[2]).toMatchObject({ timeout: 605_000 })
})

it('passes the configured budget to both the Python checks and their supervisor', async () => {
  const root = await runtime()
  smokePrimaryRuntime(root, { DSH_PRIMARY_RUNTIME_SMOKE_TIMEOUT_MS: '300000' })
  const office = vi.mocked(execFileSync).mock.calls.find(call => call[1]?.some(arg => arg.endsWith('smoke.py')))
  expect(office?.[1]?.at(-1)).toBe('300000')
  expect(office?.[2]).toMatchObject({ timeout: 305_000 })
})

it.each(['0', '-1', 'bad', '1.5', '3600001'])(
  'rejects invalid smoke budget %s before starting a child', async (budget) => {
    const root = await runtime()
    expect(() => { smokePrimaryRuntime(root, { DSH_PRIMARY_RUNTIME_SMOKE_TIMEOUT_MS: budget }) })
      .toThrow('DSH_PRIMARY_RUNTIME_SMOKE_TIMEOUT_MS')
    expect(execFileSync).not.toHaveBeenCalled()
  },
)

it('checks Python child deadlines with standard-library unit tests and no payload preparation', async () => {
  const child = await vi.importActual<typeof import('node:child_process')>('node:child_process')
  const result = child.execFileSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-I', '-B', join(import.meta.dirname, 'smoke_test.py')], { encoding: 'utf8', timeout: 30_000 })
  expect(result).toContain('virtual environment pip check')
})
