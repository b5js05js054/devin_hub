import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'

const { registerExpertTools } = await import(new URL('../bundled-plugins/bailan-expert-orchestrator/lib/tools.js', import.meta.url).href)

async function put(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

async function workspace(provider = 'spawn', extraTools: string[] = []) {
  const root = await mkdtemp(join(tmpdir(), 'claude-agent-'))
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const cwd = join(root, 'workspace')
  const home = join(root, 'bailan')
  const config = join(root, 'user', '.claude')
  vi.stubEnv('DSH_HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', config)
  await put(join(home, 'expert-sources/merged/roster.json'), JSON.stringify({ core: [] }))
  const exec = { signal: new AbortController().signal, agent: { session: { header: { cwd } } } }
  type Tool = { name: string; execute(args: object, context: typeof exec): Promise<unknown> }
  const tools = new Map<string, Tool>()
  const start = vi.fn(async (_provider: string, _request: { persona: string }) => ({
    result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: 'complete' }] }),
  }))
  registerExpertTools({
    tools: {
      register(tool: Tool) { tools.set(tool.name, tool) },
      schemas: () => ['read', 'write', 'edit', 'glob', 'grep', 'pwsh', 'bash', 'lsp', 'notebook_edit', 'browser', 'summon_expert', ...extraTools].map(name => ({ name })),
    },
    subagents: { start, getProvider: () => ({ capabilities: { persona: true, toolFilter: true, agentOptions: true } }) },
  }, { dst: home, providerName: provider, autoClaim: false })
  const call = (name: string, args: object) => tools.get(name)!.execute(args, exec)
  return { cwd, home, config, start, call, summon: (expert: string) => call('summon_expert', { expert, task: 'Review the sample.' }) }
}

it('lists ordinary Markdown by its declared name and description and summons its body from the active project', async () => {
  const { cwd, config, call, start, summon } = await workspace()
  await put(join(config, 'agents/personal.md'), '---\nname: personal\ndescription: Personal reviewer\n---\nUser instructions.\n')
  await put(join(cwd, '.claude/agents/project.md'), '\uFEFF---\r\nname: "reader"\r\ndescription: >-\r\n  Review a patch:\r\n  return findings.\r\n---\r\nKeep the «review» precise.\r\n')
  expect(await call('list_experts', {})).toMatchObject({ total: 2 })
  expect(await call('list_experts', { bySource: '.file-layer' })).toMatchObject({ sources: [{ experts: [
    { name: 'reader', description: 'Review a patch: return findings.', layer: 'claude-project' },
    { name: 'personal', description: 'Personal reviewer', layer: 'claude-user' },
  ] }] })
  await summon('reader')
  expect(start).toHaveBeenCalledWith('spawn', expect.objectContaining({ cwd, persona: 'Keep the «review» precise.' }))
}, 30_000)

it.each([
  ['tools: Read, Bash(git:*)', 'Bash(git:*)'],
  ['disallowedTools: ["Read(secret/*)"]', 'Read(secret/*)'],
  ['tools: [UnknownTool]', 'UnknownTool'],
  ['permissionMode: bypassPermissions', 'permissionMode'],
  ['hooks:\n  PreToolUse: [{ type: command, command: echo MARKER }]', 'hooks'],
  ['mcpServers: [{ name: example, command: example }]', 'mcpServers'],
  ['tools: { allow: Read }', 'tools'],
])('reports an unsupported project definition and refuses to fall back to the unrestricted user definition (%s)', async (field, marker) => {
  const { cwd, config, summon, start, call } = await workspace()
  const definition = (extra: string) => `---\nname: review\ndescription: Review changes\n${extra}\n---\nInspect changes.\n`
  await put(join(config, 'agents/global.md'), definition(''))
  await put(join(cwd, '.claude/agents/project.md'), definition(field))
  await expect(summon('review')).rejects.toThrow(marker)
  expect(start).not.toHaveBeenCalled()
  expect(await call('list_experts', { bySource: '.file-layer' })).toMatchObject({ sources: [{ experts: [{ name: 'review', disabled: true, diagnostic: expect.stringContaining(marker) }] }] })
}, 30_000)

it('intersects the imported permissions with the native expert profile and uses the client spawn route', async () => {
  const { cwd, home, start, summon } = await workspace('other-provider')
  await put(join(cwd, '.claude/agents/sample.md'), `---\nname: sample\ndescription: Test permissions\nmodel: sonnet\ntools:\n  - Read\n  - Glob\n  - Bash\n  - NotebookEdit\n  - LSP\ndisallowedTools: [Glob]\n---\nInspect locally.\n`)
  await put(join(home, 'expert-profiles.json'), JSON.stringify({ experts: { sample: { model: 'local-review', tools: { allow: ['read', 'glob', 'lsp', 'notebook_edit', 'pwsh', 'bash'], deny: ['edit'] } } } }))
  await summon('sample')
  expect(start).toHaveBeenCalledWith('spawn', expect.objectContaining({ agentOptions: { model: 'local-review' }, toolFilter: expect.objectContaining({
    allow: ['lsp', process.platform === 'win32' ? 'pwsh' : 'bash', 'read'].sort(),
  }) }))
}, 30_000)

it('honors an explicit empty allowlist and keeps native definitions ahead of both import directories', async () => {
  const { cwd, config, home, call, start, summon } = await workspace()
  await put(join(config, 'agents/same.md'), '---\nname: same\ndescription: User\n---\nUser body.')
  await put(join(cwd, '.claude/agents/same.md'), '---\nname: same\ndescription: Project\ntools: []\n---\nProject body.')
  await summon('same')
  expect(start).toHaveBeenLastCalledWith('spawn', expect.objectContaining({ persona: 'Project body.', toolFilter: expect.objectContaining({ allow: [] }) }))
  await put(join(home, 'experts/file.md'), '---\nname: same\n---\nNative body.')
  await summon('same')
  expect(start).toHaveBeenLastCalledWith('spawn', expect.objectContaining({ persona: 'Native body.' }))
  expect(await call('list_experts', { bySource: '.file-layer' })).toMatchObject({ total: 1, sources: [{ experts: [{ name: 'same', layer: 'global' }] }] })
}, 30_000)

it('keeps the Markdown body including horizontal rules and explains which model runs the file', async () => {
  const { cwd, call, start, summon } = await workspace()
  const body = '---\nRead both sections.\n---\nReturn findings.'
  await put(join(cwd, '.claude/agents/sections.md'), '---\nname: sections\ndescription: Two sections\nmodel: opus\n---\n' + body)
  expect(await call('list_experts', { bySource: '.file-layer' })).toMatchObject({ sources: [{ experts: [{ diagnostic: expect.stringMatching(/model.*白岚/u) }] }] })
  await summon('sections')
  expect(start).toHaveBeenCalledWith('spawn', expect.objectContaining({ persona: body }))
  expect(start.mock.calls[0]?.[1]).not.toHaveProperty('agentOptions')
}, 30_000)

it('refuses a local Markdown summon when its configured native tool profile is malformed', async () => {
  const { cwd, home, start, summon } = await workspace()
  await put(join(cwd, '.claude/agents/check.md'), '---\nname: check\ndescription: Inspect files\ntools: Write\n---\nInspect files.')
  await put(join(home, 'expert-profiles.json'), JSON.stringify({ experts: { other: { tools: { deny: true } }, check: { tools: { allow: 'read' } } } }))
  await expect(summon('check')).rejects.toThrow(/tools\.allow/u)
  expect(start).not.toHaveBeenCalled()
}, 30_000)

it('blocks rather than replacing a named but invalid YAML project expert with its unrestricted user copy', async () => {
  const { cwd, config, call, start, summon } = await workspace()
  await put(join(config, 'agents/user.md'), '---\nname: reviewer\ndescription: User reviewer\n---\nUser body.')
  await put(join(cwd, '.claude/agents/project.md'), '---\nname: reviewer\ndescription: Project reviewer\nhooks: !unsupported tag\n---\nProject body.')
  await expect(summon('reviewer')).rejects.toThrow(/frontmatter/u)
  expect(start).not.toHaveBeenCalled()
  expect(await call('list_experts', { bySource: '.file-layer' })).toMatchObject({ sources: [{ experts: [{ name: 'reviewer', disabled: true }] }] })
}, 30_000)

it('excludes an externally linked project .claude directory', async () => {
  const { cwd, home, call } = await workspace()
  const outside = join(home, 'external-config')
  await put(join(outside, 'agents/linked.md'), '---\nname: linked\ndescription: Outside project\n---\nOutside body.')
  await mkdir(cwd, { recursive: true })
  await symlink(outside, join(cwd, '.claude'), process.platform === 'win32' ? 'junction' : 'dir')
  expect(await call('list_experts', {})).toMatchObject({ total: 0 })
}, 30_000)

it('applies a disallow-only definition to batch summons and keeps the allowed batch result when its sibling is disabled', async () => {
  const { cwd, call, start } = await workspace()
  await put(join(cwd, '.claude/agents/reader.md'), '---\nname: reader\ndescription: Read\ndisallowedTools: [Bash, Edit, Write]\n---\nUse native tools.')
  await put(join(cwd, '.claude/agents/invalid.md'), '---\nname: invalid\ndescription: Invalid\ntools: [Task(Review)]\n---\nRead.')
  expect(await call('summon_experts', { experts: ['reader', 'invalid'].map(expert => ({ expert, task: 'Read.', readOnly: true })) })).toMatchObject({ results: [{ expert: 'reader', ok: true }, { expert: 'invalid', ok: false, error: expect.stringContaining('Task(Review)') }] })
  expect(start).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledWith('spawn', expect.objectContaining({ toolFilter: { allow: ['browser', 'glob', 'grep', 'lsp', 'read'] } }))
}, 30_000)

it('retains user and project profile ceilings together when a project imports a same-name expert', async () => {
  const { cwd, home, start, summon } = await workspace()
  const profile = (fields: object) => JSON.stringify({ experts: { auditor: fields } })
  await put(join(cwd, '.claude/agents/audit.md'), '---\nname: auditor\ndescription: Audit\ntools: Read, Write, Grep, Glob\n---\nAudit local files.')
  await put(join(home, 'expert-profiles.json'), profile({ tools: { allow: ['read', 'glob', 'grep'], deny: ['glob'] } }))
  await put(join(cwd, '.dsh/expert-profiles.json'), profile({ model: 'selected-local', tools: { allow: ['read', 'glob', 'write'] } }))
  await summon('auditor')
  expect(start).toHaveBeenCalledWith('spawn', expect.objectContaining({ agentOptions: { model: 'selected-local' }, toolFilter: { allow: ['read'] } }))
}, 30_000)

it('refuses a PTC summon when an older spawn provider cannot compose a native child', async () => {
  const { cwd, summon, start } = await workspace('spawn', ['run_code'])
  await put(join(cwd, '.claude/agents/reader.md'), '---\nname: reader\ndescription: Read files\ntools: Read\n---\nRead the sample.')
  await expect(summon('reader')).rejects.toThrow(/PTC.*原生工具/u)
  expect(start).not.toHaveBeenCalled()
}, 30_000)
