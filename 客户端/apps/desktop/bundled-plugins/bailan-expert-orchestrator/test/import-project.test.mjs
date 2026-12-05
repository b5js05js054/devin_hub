import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, lstat, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseImport } from '../lib/import/project.js'
import { ProjectImports } from '../lib/import/workspace.js'
import { parseExpertFile } from '../lib/expert-files.js'

const source = 'local-review.md'
const body = 'Review the selected document.'
const expert = { kind: 'expert', source, text: ['---', 'name: reviewer', 'description: Review docs', 'version: 1.2', 'requiresSkills: [proofread]', '---', body].join('\n') }

test('previews the project path, local source, version and required skills', () => {
  const parsed = parseImport(expert)
  assert.equal(parsed.path, '.dsh/experts/reviewer.md')
  assert.deepEqual(parsed.requiresSkills, ['proofread'])
  assert.equal(parsed.source, source)
  assert.equal(parsed.version, '1.2')
  assert.equal(parsed.body, body)
  assert.equal(parseExpertFile(parsed.document).expert.name, 'reviewer')
  assert.match(parsed.document, /local-review\.md/)
})

test('imports a skill with literal metadata into its native skill directory', () => {
  const parsed = parseImport({ ...expert, kind: 'skill', text: ['---', 'name: proofread', 'description: "Review: notes"', '---', 'Check headings.'].join('\n') })
  assert.equal(parsed.path, '.dsh/skills/proofread/SKILL.md')
  assert.equal(parsed.description, 'Review: notes')
  assert.match(parsed.version, /^[a-f0-9]{12}$/)
  assert.match(parsed.document, /Check headings\./)
})

test('rejects unsupported behavior fields, unsafe names and oversized UTF-8 input', () => {
  for (const field of ['hooks: [run]', 'tools: [Read]', 'disallowedTools: [Write]', 'permissionMode: allow', 'requiresSkills: [../other]']) {
    assert.throws(() => parseImport({ ...expert, text: expert.text.replace('requiresSkills: [proofread]', field) }))
  }
  for (const name of ['../outside', 'NUL', 'aux', 'foo:bar']) assert.throws(() => parseImport({ ...expert, text: expert.text.replace('name: reviewer', 'name: ' + name) }))
  assert.throws(() => parseImport({ ...expert, source: '../source.md' }))
  assert.throws(() => parseImport({ ...expert, text: expert.text + '白'.repeat(23000) }))
})

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'expert-markdown-import-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6 }))
  const directory = join(root, 'project')
  await mkdir(directory)
  const session = { id: 'fixture', header: { cwd: directory } }
  const skillSet = new Set(['proofread'])
  const services = new Map()
  const probe = async (path, follow) => {
    try {
      const file = await (follow ? stat : lstat)(path)
      return { type: file.isSymbolicLink() ? 'symlink' : file.isDirectory() ? 'directory' : 'file' }
    } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
  }
  const fs = {
    async resolve(path, { cwd } = {}) {
      const absolute = resolve(cwd || directory, path)
      const canonical = async path => {
        try { return await realpath(path) } catch (error) {
          if (error.code !== 'ENOENT') throw error
          const parent = resolve(path, '..')
          return join(await canonical(parent), relative(parent, path))
        }
      }
      return { displayPath: absolute, targetKey: await canonical(absolute) }
    },
    processPath(target) { return target.targetKey },
    processPathFromHostPath(path) { return resolve(path) },
    contains(parent, child) {
      const path = relative(parent.targetKey, child.targetKey)
      return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
    },
    lstat(path, { cwd } = {}) { return probe(resolve(cwd || directory, path), false) },
    stat(target) { return probe(target.targetKey, true) },
    makeDirectory(target) { return mkdir(target.targetKey) },
    writeText(target, document, intent) {
      assert.equal(intent.kind, 'createIfAbsent')
      return writeFile(target.targetKey, document, { flag: 'wx' })
    },
  }
  const policy = { mode: 'workspace-write', workspaceRoot: directory }
  services.set('sessions', { get: id => id === session.id ? session : undefined })
  services.set('sandboxPolicy', { resolve: () => policy })
  services.set('fs', fs)
  services.set('skills', { snapshot: async () => ({ complete: true, skills: [...skillSet].map(name => ({ name })) }) })
  const env = { DSH_HOME: join(root, 'home'), CLAUDE_CONFIG_DIR: join(root, 'claude') }
  const ctx = { get: name => services.get(name) }
  const imports = new ProjectImports(() => [], env)
  return { ctx, imports, session, directory, root, policy, skillSet }
}

test('preview writes nothing, confirms only the displayed definition and rejects a second create', async t => {
  const { imports, ctx, directory } = await project(t)
  const preview = await imports.preview(ctx, 'fixture', expert)
  assert.deepEqual(preview.missing, [])
  assert.equal(preview.conflict, false)
  await assert.rejects(stat(join(directory, '.dsh')), { code: 'ENOENT' })
  await assert.rejects(imports.confirm(ctx, 'fixture', { ...expert, text: expert.text + ' different' }, preview.token), /stale/)
  await imports.confirm(ctx, 'fixture', expert, preview.token)
  const document = await readFile(join(directory, preview.path), 'utf8')
  assert.equal(parseExpertFile(document).expert.name, 'reviewer')
  assert.equal((await imports.preview(ctx, 'fixture', expert)).conflict, true)
  await assert.rejects(imports.confirm(ctx, 'fixture', expert, preview.token))
  assert.equal(await readFile(join(directory, preview.path), 'utf8'), document)
})

test('expires a preview after the selected source bytes, session cwd or permission scope change', async t => {
  const { imports, ctx, directory, session, policy } = await project(t)
  const input = { ...expert, kind: 'skill' }
  await mkdir(join(directory, '.git'))
  const preview = await imports.preview(ctx, 'fixture', input)
  const withNewline = { ...input, text: input.text + '\n' }
  assert.equal(parseImport(input).document, parseImport(withNewline).document)
  await assert.rejects(imports.confirm(ctx, 'fixture', withNewline, preview.token), /stale/)
  const child = join(directory, 'subdir')
  await mkdir(child)
  session.header.cwd = child
  await assert.rejects(imports.confirm(ctx, 'fixture', input, preview.token), /stale/)
  session.header.cwd = directory
  policy.mode = 'danger-full-access'
  await assert.rejects(imports.confirm(ctx, 'fixture', input, preview.token), /stale/)
  await assert.rejects(stat(join(directory, '.dsh')), { code: 'ENOENT' })
})

test('requires the owner and rechecks an expert name discovered under a different filename', async t => {
  const { imports, ctx, directory } = await project(t)
  const preview = await imports.preview(ctx, 'fixture', expert)
  const denied = { ...ctx, invocation: { peer: { principal: { kind: 'guest' } } } }
  await assert.rejects(imports.preview(denied, 'fixture', expert), /owner-required/)
  await assert.rejects(imports.confirm(denied, 'fixture', expert, preview.token), /owner-required/)
  const path = join(directory, '.dsh', 'experts')
  await mkdir(path, { recursive: true })
  await writeFile(join(path, 'first-file.md'), expert.text)
  assert.equal((await imports.preview(ctx, 'fixture', expert)).conflict, true)
  await assert.rejects(imports.confirm(ctx, 'fixture', expert, preview.token), /duplicate/)
  await assert.rejects(stat(join(directory, preview.path)), { code: 'ENOENT' })
})

test('revalidates required skills and refuses a read-only session or a linked .dsh', async t => {
  const { imports, ctx, directory, root, policy, skillSet } = await project(t)
  const initial = await imports.preview(ctx, 'fixture', expert)
  skillSet.clear()
  assert.deepEqual((await imports.preview(ctx, 'fixture', expert)).missing, ['proofread'])
  await assert.rejects(imports.confirm(ctx, 'fixture', expert, initial.token))
  skillSet.add('proofread')
  policy.mode = 'read-only'
  await assert.rejects(imports.confirm(ctx, 'fixture', expert, initial.token), /read-only/)
  policy.mode = 'workspace-write'
  await symlink(root, join(directory, '.dsh'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(imports.preview(ctx, 'fixture', expert), /unsafe/)
  await assert.rejects(stat(join(root, 'experts')), { code: 'ENOENT' })
})

