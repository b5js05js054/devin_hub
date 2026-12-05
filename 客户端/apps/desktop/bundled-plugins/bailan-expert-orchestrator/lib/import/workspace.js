import { createHmac, randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join } from 'node:path'
import { expertFileDirs, loadFileExperts } from '../expert-files.js'
import { parseImport } from './project.js'

function fail(reason) {
  throw new Error('project-import/' + reason)
}

async function workspace(ctx, sessionId, kind) {
  if (ctx.invocation && ctx.invocation.peer?.principal?.kind !== 'owner') fail('owner-required')
  const session = ctx.get('sessions')?.get(sessionId)
  const fs = ctx.get('fs')
  const policy = session && ctx.get('sandboxPolicy')?.resolve({ session })
  if (!session || !fs || !policy) fail('workspace-unavailable')
  const cwd = ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
  if (!cwd || !isAbsolute(cwd) || fs.processPathFromHostPath(cwd) !== cwd) fail('local-workspace-required')
  const signal = ctx.invocation?.signal
  let directory = cwd
  if (kind === 'skill') {
    // The filesystem skill provider discovers .dsh/skills at the nearest Git root.
    for (let candidate = cwd; ; candidate = dirname(candidate)) {
      if (await fs.lstat(join(candidate, '.git'), undefined, signal)) { directory = candidate; break }
      if (candidate === dirname(candidate)) break
    }
  }
  const root = await fs.resolve(directory, { signal })
  const allowed = await fs.resolve(policy.workspaceRoot, { signal })
  if (!fs.contains(allowed, root) || (await fs.stat(root, signal))?.type !== 'directory') fail('outside-workspace')
  return { fs, cwd, root, directory, policy, signal }
}

async function inspectPath(scope, path, create) {
  const { fs, directory, root, signal, policy } = scope
  const segments = path.split('/')
  let current = directory
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment)
    const last = index === segments.length - 1
    const target = await fs.resolve(current, { signal })
    const info = await fs.lstat(current, undefined, signal)
    if (!fs.contains(root, target) || info?.type === 'symlink') fail('unsafe-path')
    if (last) return { target, exists: info !== undefined }
    if (info && info.type !== 'directory') fail('unsafe-path')
    if (!info && create) {
      try { await fs.makeDirectory(target, signal, policy) }
      catch (error) {
        // Two imports may create their shared .dsh or skills directory concurrently.
        if ((await fs.lstat(current, undefined, signal))?.type !== 'directory') throw error
      }
    }
  }
}

/** Preview and confirm a local Markdown definition against one live workspace. A service reload expires old previews. */
export class ProjectImports {
  constructor(rosterNames, env = process.env) {
    this.rosterNames = rosterNames
    this.env = env
    this.key = randomBytes(32)
  }

  async inspect(ctx, sessionId, input) {
    const parsed = parseImport(input)
    const scope = await workspace(ctx, sessionId, parsed.kind)
    const { fs, cwd, directory, signal } = scope
    let { exists: conflict } = await inspectPath(scope, parsed.path, false)
    if (parsed.kind === 'expert') {
      const names = this.rosterNames().concat(loadFileExperts(expertFileDirs(cwd, this.env)).all.map(expert => expert.name))
      conflict ||= names.some(name => typeof name === 'string' && name.toLowerCase() === parsed.name.toLowerCase())
    }
    const missing = []
    if (parsed.kind === 'skill' || parsed.requiresSkills.length) {
      const agent = ctx.get('agents')?.get(sessionId)
      const snapshot = await ctx.get('skills')?.snapshot({ cwd, scope: agent, signal })
      if (!snapshot?.complete) fail('catalog-unavailable')
      const available = new Set(snapshot.skills.map(skill => skill.name))
      conflict ||= parsed.kind === 'skill' && available.has(parsed.name)
      missing.push(...parsed.requiresSkills.filter(name => !available.has(name)))
    }
    const confirmation = [sessionId, cwd, fs.processPath(scope.root), scope.policy.mode, scope.policy.workspaceRoot,
      input.kind, input.source, input.text, parsed.document, missing, conflict]
    const token = createHmac('sha256', this.key).update(JSON.stringify(confirmation)).digest('hex')
    const { document, ...preview } = parsed
    return { scope, document, preview: { ...preview, directory, conflict, missing, token } }
  }

  async preview(ctx, sessionId, input) {
    return (await this.inspect(ctx, sessionId, input)).preview
  }

  async confirm(ctx, sessionId, input, token) {
    const { scope, document, preview } = await this.inspect(ctx, sessionId, input)
    if (scope.policy.mode === 'read-only') fail('read-only')
    if (preview.conflict) fail('duplicate')
    if (preview.missing.length) fail('dependencies')
    if (preview.token !== token) fail('stale-preview')
    const { target, exists } = await inspectPath(scope, preview.path, true)
    if (exists) fail('duplicate')
    await scope.fs.writeText(target, document, { kind: 'createIfAbsent' }, scope.signal, scope.policy)
    return { path: preview.path }
  }
}
