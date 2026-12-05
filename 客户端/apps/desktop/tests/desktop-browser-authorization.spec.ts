/** Run the bundled provider's authorization checks without a user browser. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it('lists and revokes user-tab consent without implicit grants or reusable stale refs', async () => {
  const suite = fileURLToPath(new URL('../bundled-plugins/dsh-computer-use-win/tests/authorization.test.mjs', import.meta.url))
  const result = await promisify(execFile)(process.execPath, ['--test', suite], {
    timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
  }).catch((error: unknown) => {
    if (!(error instanceof Error)) throw error
    const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
    const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
    throw new Error([error.message, stdout, stderr].filter(Boolean).join('\n'))
  })
  expect(result.stdout).toContain('fail 0')
}, 35_000)
