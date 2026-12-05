/** Exercise the release-owned MCP process, not a replacement discovery implementation. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it, onTestFinished } from 'vitest'

it.skipIf(process.platform !== 'win32')('keeps browser discovery independent of a desktop process exit', async () => {
  const controller = new AbortController()
  onTestFinished(() => { controller.abort() })
  const suite = fileURLToPath(new URL('../bundled-plugins/dsh-computer-use-win/tests/discovery.test.mjs', import.meta.url))
  const result = await promisify(execFile)(process.execPath, ['--test', suite], {
    signal: controller.signal, timeout: 300_000, maxBuffer: 1024 * 1024, windowsHide: true,
  }).catch((error: unknown) => {
    if (!(error instanceof Error)) throw error
    const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
    const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
    throw new Error([error.message, stdout, stderr].filter(Boolean).join('\n'))
  })
  expect(result.stdout).toContain('fail 0')
}, 310_000)
