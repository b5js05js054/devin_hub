/** Plain-Node guard against duplicate Team identities across published entries and compatibility modules. */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageDir = fileURLToPath(new URL('..', import.meta.url))
const root = resolve(packageDir, '../../..')
const artifact = (path: string): string => join(root, path)
const artifactUrl = (path: string): string => pathToFileURL(artifact(path)).href
const requiredArtifacts = [
  'packages/team/agent-team/lib/index.js',
  'packages/experimental/agent-team/lib/index.js',
].every(path => existsSync(artifact(path)))

describe.skipIf(!requiredArtifacts)('published Team module identities', () => {
  it('shares service, error, branded constructors, and every legacy helper with the canonical emitted modules', async () => {
    const script = `
      const canonical = await import('@deepseek-ai/dsh-agent-team')
      const legacy = await import('@deepseek-ai/dsh-experimental-agent-team')
      const emitted = await import(${JSON.stringify(artifactUrl('packages/team/agent-team/lib/types/index.js'))})
      const canonicalTypes = await import('@deepseek-ai/dsh-agent-team/types')
      const legacyTypes = await import('@deepseek-ai/dsh-experimental-agent-team/types')
      const canonicalClient = await import('@deepseek-ai/dsh-agent-team/client')
      const legacyClient = await import('@deepseek-ai/dsh-experimental-agent-team/client')
      const stems = [
        'activity', 'error', 'journal', 'lifecycle', 'persisted', 'projection', 'roster',
        'session-message', 'subagent-target', 'task-board', 'task-graph', 'task-view', 'validation',
      ]
      const legacyBase = ${JSON.stringify(artifactUrl('packages/experimental/agent-team/lib/types/'))}
      const sameExports = (left, right) => {
        const names = Object.keys(left)
        return names.length === Object.keys(right).length && names.every(name => left[name] === right[name])
      }
      const helpers = Object.fromEntries(await Promise.all(stems.map(async stem => {
        const current = await import('@deepseek-ai/dsh-agent-team/internal/' + stem)
        const previous = await import(new URL(stem + '.js', legacyBase).href)
        return [stem, sameExports(current, previous)]
      })))
      const { TeamRuntimeLifecycle } = await import(new URL('lifecycle.js', legacyBase).href)
      const lifecycle = new TeamRuntimeLifecycle(1000)
      lifecycle.close()
      console.log(JSON.stringify({
        sameService: canonical.default === legacy.default && canonical.default === emitted.default
          && canonical.default === canonical.TeamService && canonical.default === legacy.TeamService,
        sameError: canonical.TeamError === legacy.TeamError && canonical.TeamError === emitted.TeamError,
        sameIds: ['TeamId', 'TeamTaskId', 'TeamMessageId'].every(name =>
          canonical[name] === legacy[name] && canonical[name] === canonicalTypes[name]
          && canonicalTypes[name] === legacyTypes[name]),
        sameClient: sameExports(canonicalClient, legacyClient),
        helpers,
        cancellation: {
          rootError: lifecycle.reason instanceof canonical.TeamError,
          compatibilityError: lifecycle.reason instanceof legacy.TeamError,
          code: lifecycle.reason.code,
        },
      }))
    `
    const result = await runPlainNode(script)
    expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
    expect(JSON.parse(result.stdout.trim().split('\n').at(-1) ?? '{}')).toEqual({
      sameService: true,
      sameError: true,
      sameIds: true,
      sameClient: true,
      helpers: {
        activity: true, error: true, journal: true, lifecycle: true, persisted: true, projection: true, roster: true,
        'session-message': true, 'subagent-target': true, 'task-board': true, 'task-graph': true, 'task-view': true, validation: true,
      },
      cancellation: { rootError: true, compatibilityError: true, code: 'TEAM_DISPOSED' },
    })
  })
})

function runPlainNode(script: string): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise(resolveRun => {
    execFile(process.execPath, ['--input-type=module', '-e', script], {
      cwd: packageDir, encoding: 'utf8', timeout: 30_000,
    }, (error, stdout, stderr) => {
      resolveRun({ exitCode: error === null ? 0 : typeof error.code === 'number' ? error.code : null, stdout, stderr })
    })
  })
}
