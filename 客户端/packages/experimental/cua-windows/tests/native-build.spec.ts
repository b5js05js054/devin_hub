/** Source preparation never installs an SDK and never starts desktop operations. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import { expect, it, onTestFinished } from 'vitest'
import { prepareNativeExecutable } from '../src/native-build.ts'

it('resolves a packaged helper without starting a compiler or application', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cua-payload-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Subprocess)
  const executable = join(root, 'native', 'bin', 'win-x64', 'dsh-cua-windows.exe')
  await mkdir(dirname(executable), { recursive: true })
  await writeFile(executable, 'fixture executable bytes')
  expect(await prepareNativeExecutable({ packageRoot: root, architecture: 'x64', subprocess: ctx.subprocess,
    signal: new AbortController().signal, timeoutMs: 1000, graceMs: 100 })).toBe(executable)
})
