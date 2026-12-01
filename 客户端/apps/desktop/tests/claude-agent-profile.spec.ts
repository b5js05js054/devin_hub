/** Keyless local spawn tests. DSH_EXPERT_CLAUDE_DSH_ROOT may point to an extracted resources/dsh. */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { execa } from 'execa'
import { expect, it, onTestFinished } from 'vitest'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'

async function launch(prompt: string, setup: (cwd: string, agents: string, home: string) => Promise<void>, mode: 'native' | 'ptc' = 'native') {
  const root = await mkdtemp(join(tmpdir(), 'claude-agent-profile-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 3 }), 60_000)
  const cwd = join(root, 'workspace')
  const userHome = join(root, 'user')
  const temp = join(root, 'temp')
  await mkdir(cwd)
  await mkdir(userHome)
  await mkdir(temp)
  const home = join(userHome, '.dsh')
  const profile = join(home, 'profiles/headless')
  const modules = join(profile, 'node_modules')
  const runtime = process.env.DSH_EXPERT_CLAUDE_DSH_ROOT
  const electron = process.env.DSH_EXPERT_CLAUDE_ELECTRON
  const directory = process.platform === 'win32' ? 'junction' : 'dir'
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-headless', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', 'bailan-expert-orchestrator'] } },
  }))
  if (runtime) {
    await symlink(join(runtime, 'node_modules'), modules, directory)
  } else {
    const packages = join(modules, '@deepseek-ai')
    await mkdir(packages, { recursive: true })
    for (const [name, relative] of [['dsh', '../../cli'], ['dsh-tools', '../../../packages/core/tools'], ['dsh-llm', '../../../packages/llm/llm']] as const) {
      await symlink(fileURLToPath(new URL(relative, import.meta.url)), join(packages, name), directory)
    }
    await symlink(dirname(createRequire(import.meta.url).resolve('js-yaml/package.json')), join(modules, 'js-yaml'), directory)
    stageDesktopExpertBundle(profile)
  }
  const agents = join(cwd, '.claude/agents')
  await mkdir(agents, { recursive: true })
  await setup(cwd, agents, home)
  const model = join(profile, 'local-model.mjs')
  await copyFile(new URL('./claude-agent-model.mjs', import.meta.url), model)
  await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-deepseek
  disabled: true
- id: session-title-llm
  disabled: true
- id: tools
  config: { mode: ${mode} }
- insert:
    - id: subagent-model-selection-settings
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config: { default: expert-orchestrator }
    - id: local-model
      name: '${pathToFileURL(model).href}'
`)
  const launch = resolveExampleLaunch({
    srcBin: fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url)), sourceImport: 'tsx/esm',
    tsconfigPath: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
    ...(runtime && { mode: 'lib', libBin: join(runtime, 'node_modules/@deepseek-ai/dsh/lib/bin.js') }),
    configArgs: ['--profile', 'headless', prompt],
    env: { DSH_HOME: home, DSH_AGENTS_HOME: join(userHome, '.agents'), CLAUDE_CONFIG_DIR: join(userHome, '.claude'),
      DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: '', ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: '',
      ...(electron && { ELECTRON_RUN_AS_NODE: '1' }), TEMP: temp, TMP: temp, USERPROFILE: userHome, HOME: userHome,
    },
  })
  // A Windows PTC parent starts a sandboxed worker both to dispatch the child and to collect it.
  const timeout = mode === 'ptc' ? 300_000 : 180_000
  const run = await execa(electron ?? launch.command, launch.args, { cwd, env: launch.env, input: '', timeout, reject: false })
  const output = run.stdout.split(/\r?\n/u).filter(line => !line.startsWith('[dsh-expert-orchestrator]')).join('\n')
  expect(run.exitCode, [run.shortMessage, run.stderr, output].filter(Boolean).join('\n')).toBe(0)
  return { cwd, output }
}

function resultFor(output: string, prefix: string): unknown {
  const result = output.split('\n').find(line => line.startsWith(prefix + ' '))
  expect(result, output).toBeDefined()
  return JSON.parse(result!.slice(prefix.length + 1))
}

it('runs a local Markdown expert through the desktop bundle and retains direct tool restrictions on cold resume', async () => {
  const marker = randomUUID()
  const { cwd, output } = await launch('Delegate a local project review.', async (cwd, agents, home) => {
    await writeFile(join(agents, 'local.md'), '---\nname: local-reviewer\ndescription: Local project review\nmodel: sonnet\ntools: [Read, Write, Glob, NotebookEdit]\ndisallowedTools: Glob\n---\nLOCAL_REVIEWER_PERSONA\n')
    await writeFile(join(home, 'expert-profiles.json'), JSON.stringify({ experts: { 'local-reviewer': { tools: { deny: ['write'] } } } }))
    await writeFile(join(cwd, 'sample.txt'), marker)
  })
  const parentModel = /^PARENT_MODEL (.+)$/mu.exec(output)?.[1]
  expect(parentModel, output).toBeTruthy()
  expect(parentModel).not.toBe('sonnet')
  const first = resultFor(output, 'FIRST') as { answer: string }
  expect(first).toMatchObject({
    expert: 'local-reviewer', answer: expect.any(String) as string,
    execution: {
      model: { value: parentModel, source: 'request-header' },
      toolMode: { value: 'native', source: 'request-header' },
    },
    delivery: { bytes: Buffer.byteLength(JSON.stringify(first)), maxBytes: 32768, truncated: false },
  })
  const firstReport: unknown = JSON.parse(first.answer)
  for (const report of [firstReport, resultFor(output, 'RESUMED')]) {
    expect(report).toMatchObject({
      model: parentModel, offered: ['read'], read: expect.stringContaining(marker) as string,
      writeDenied: true, write: expect.stringContaining('专家工具权限拒绝 write') as string,
      notebookDenied: true, notebook: expect.stringContaining('专家工具权限拒绝 notebook_edit') as string,
    })
  }
  await expect(readFile(join(cwd, 'must-stay-absent.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
}, 210_000)

it('only the summoned expert expressly allowed NotebookEdit changes its own Markdown cell', async () => {
  const original = randomUUID()
  const definitions = {
    'read-only': 'tools: Read',
    'cell-editor': 'tools: [Read, NotebookEdit]',
    'deny-edit': 'tools: [Read, NotebookEdit]\ndisallowedTools: Edit',
    'deny-write': 'tools: [Read, NotebookEdit]\ndisallowedTools: Write',
  }
  const { cwd, output } = await launch('Exercise notebook policies.', async (cwd, agents) => {
    for (const [name, rules] of Object.entries(definitions)) {
      await writeFile(join(agents, `${name}.md`), `---\nname: ${name}\ndescription: Check notebook access\n${rules}\n---\nLOCAL_NOTEBOOK_CASE ${name}\n`)
      await writeFile(join(cwd, name + '.ipynb'), JSON.stringify({
        nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ id: 'intro', cell_type: 'markdown', metadata: {}, source: original }],
      }))
    }
  })
  const batch = JSON.parse(output) as { results: { expert: string; answer: string }[] }
  expect(batch).toMatchObject({
    delivery: { bytes: Buffer.byteLength(JSON.stringify(batch)), maxBytes: 32768, truncated: false },
  })
  expect(batch.results.map(result => result.expert)).toEqual(Object.keys(definitions))
  for (const result of batch.results) {
    const name = result.expert
    expect(result).toMatchObject({
      ok: true, answer: expect.any(String) as string, execution: { toolMode: { value: 'native', source: 'request-header' } },
    })
    const allowed = name === 'cell-editor'
    expect(resultFor(result.answer, 'NOTEBOOK ' + name)).toMatchObject({
      offered: allowed ? ['notebook_edit', 'read'] : ['read'], read: expect.stringContaining(original) as string,
      denied: !allowed, result: expect.stringContaining(allowed ? 'replace succeeded' : '专家工具权限拒绝 notebook_edit') as string,
    })
    const notebook = JSON.parse(await readFile(join(cwd, name + '.ipynb'), 'utf8')) as { cells: { source: string }[] }
    expect(notebook.cells[0]!.source).toBe(allowed ? 'Reviewed cell' : original)
  }
}, 210_000)

it('a PTC parent summons a native reader whose executor rejects run_code', async () => {
  const marker = randomUUID()
  const { output } = await launch('Delegate the PTC reader.', async (cwd, agents) => {
    await writeFile(join(agents, 'reader.md'), '---\nname: reader\ndescription: Read a test file\ntools: Read\n---\nLOCAL_PTC_READER\n')
    await writeFile(join(cwd, 'sample.txt'), marker)
  }, 'ptc')
  expect(output).toContain('PARENT_TOOLS run_code')
  expect(output).toContain('CHILD_TOOLS [read]')
  expect(output).toContain(marker)
  expect(output).toContain('PTC_DENIED true')
  expect(output).toContain('专家工具权限拒绝 run_code')
}, 330_000)
