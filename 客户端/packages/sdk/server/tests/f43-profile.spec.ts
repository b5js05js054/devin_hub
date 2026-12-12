/** Both SDKs consume one real dsh profile; the source mode verifies this checkout without regenerated lib. */
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { createProcessDeepSeekHarness } from '../../client/src/api.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { logPath } from '@deepseek-ai/dsh-session-persistence-jsonl/src/format.ts'

it('runs prompts, commands, questions and persisted permission overrides through both SDKs and the real profile Loader', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sdk-f43-profile-'))
  const repo = fileURLToPath(new URL('../../../../', import.meta.url))
  const expectedPath = fileURLToPath(new URL('./expected/f43-profile.json', import.meta.url))
  const expected = JSON.parse(await readFile(expectedPath, 'utf8'))
  const profile = join(root, 'profiles', 'f43')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ type: 'module', dsh: { profile: { bundles: [] } } }))
  const kernel = pathToFileURL(fileURLToPath(new URL('./fixtures/f43-kernel.ts', import.meta.url))).href
  const server = pathToFileURL(fileURLToPath(new URL('../src/index.ts', import.meta.url))).href
  await writeFile(join(profile, 'cordis.patch.yml'), [
    '- insert:', `    - name: '${kernel}'`, `    - name: '${server}'`, '      inject: [agents, workingDirectory]', '',
  ].join('\n'))
  const launch = resolveExampleLaunch({
    srcBin: resolve(repo, 'apps/cli/src/bin.ts'), configArgs: ['--profile', 'f43'],
    tsconfigPath: resolve(repo, 'apps/cli/tsconfig.json'), sourceImport: 'tsx/esm',
  })
  const environment = { ...process.env, ...launch.env, DSH_HOME: root, DSH_LOG_LEVEL: 'silent', PYTHONDONTWRITEBYTECODE: '1' }
  const harness = createProcessDeepSeekHarness({
    command: launch.command, args: launch.args, cwd: root, environment: () => environment,
    description: 'dsh profile f43', initializeTimeoutMs: 30000, requestTimeoutMs: 10000,
  }, { cwd: root, provider: 'mock', model: 'mock' })
  harness.client.options.onUserQuestion = async () => ({ answers: [{ id: 'format', selected: ['CSV'] }] })
  try {
    const values = []
    for (const input of ['hello', '/compact', '/plan choose']) {
      const result = await harness.run(input, { sessionId: 'typescript-profile' })
      values.push({ input, text: result.finalResponse, reason: result.finishReason })
    }
    expect(values).toEqual(expected)
    await harness.close()
    const python = process.env.F43_PYTHON ?? 'python'
    const output = await new Promise<string>((done, reject) => {
      const child = spawn(python, [resolve(repo, 'python/sdk/tests/f43_profile_probe.py')], {
        cwd: root, env: { ...environment, PYTHONPATH: resolve(repo, 'python/sdk/src'),
          F43_EXPECTED: expectedPath, F43_LAUNCH: JSON.stringify([launch.command, ...launch.args]) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = '', stderr = ''
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
      child.once('error', reject)
      child.once('exit', code => code === 0 ? done(stdout) : reject(new Error(`Python profile probe exited ${code}: ${stderr}`)))
    })
    expect(JSON.parse(output)).toEqual(expected)
    const restored = await readFile(logPath(join(root, 'sessions'), root, SessionId('typescript-profile'), 'none'), 'utf8')
    expect(restored).toContain('danger-full-access')
  } finally {
    try { await harness.close() } finally { await rm(root, { recursive: true, force: true }) }
  }
}, 90000)
