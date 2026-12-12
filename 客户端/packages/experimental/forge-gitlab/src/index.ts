/** GitLab and explicitly configured self-managed hosts, read through existing glab credentials. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { ForgeError } from '@deepseek-ai/dsh-experimental-forge'
import type { ForgeProvider, ForgeRef, ForgeRunner, ForgeSnapshot } from '@deepseek-ai/dsh-experimental-forge'

/** Cordis plugin identifier. */
export const name = 'forge-gitlab'
/** Required provider-neutral registry. */
export const inject = ['forge']
/** Literal glab argv prefix and explicitly served hosts. */
export interface Config { command: string[]; hosts: string[] }
/** Configuration; activation never opens a network connection. */
export const Config: schema<Config> = schema.object({ command: schema.array(schema.string()).default(['glab']), hosts: schema.array(schema.string()).default(['gitlab.com']) })
const commit = z.string().regex(/^[0-9a-f]{40,64}$/u)
const mrSchema = z.object({ iid: z.number().int().positive(), title: z.string(), state: z.string(), draft: z.boolean(), web_url: z.string().url(), sha: commit,
  source_branch: z.string(), target_branch: z.string(), diff_refs: z.object({ base_sha: commit, head_sha: commit }) })
const pipelines = z.array(z.object({ id: z.number(), status: z.string(), web_url: z.string().nullable() }))
const discussions = z.array(z.object({ id: z.string(), notes: z.array(z.object({ id: z.number(), body: z.string(), author: z.object({ username: z.string() }).nullable(),
  resolvable: z.boolean().optional(), resolved: z.boolean().optional() })) }))
const changes = z.object({ diff_refs: z.object({ head_sha: commit }), changes: z.array(z.object({ old_path: z.string(), new_path: z.string(), diff: z.string() })) })

/**
 * Register GitLab MR status, pipelines, unified patches and discussions.
 * @param ctx - provider registration owner.
 * @param config - CLI argv prefix and explicitly configured hosts.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.command.length === 0 || config.command.some(arg => arg.length === 0)) throw new TypeError('forge-gitlab command must be a nonempty argv.')
  if (config.hosts.length === 0 || config.hosts.some(host => !/^[a-z0-9][a-z0-9.-]*$/u.test(host))) throw new TypeError('forge-gitlab hosts must be lowercase DNS names.')
  const api = async (run: ForgeRunner, ref: ForgeRef, endpoint: string): Promise<string> =>
    (await run([config.command[0]!, ...config.command.slice(1), 'api', '--hostname', ref.host, '--method', 'GET', endpoint])).stdout
  const provider: ForgeProvider = {
    id: 'gitlab', label: 'GitLab', hosts: [...config.hosts],
    parse(value) {
      let url: URL
      try { url = new URL(value) } catch (_invalidUrl) { return undefined }
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '' || !config.hosts.includes(url.hostname)) return undefined
      const parts = new RegExp('^/(.+)/-/merge_requests/([1-9][0-9]*)/?$', 'u').exec(url.pathname)
      if (parts === null || !Number.isSafeInteger(Number(parts[2])) || parts[1]!.split('/').length < 2) return undefined
      return { forge: 'gitlab', host: url.hostname, repository: parts[1]!, number: Number(parts[2]),
        url: `https://${url.hostname}/${parts[1]}/-/merge_requests/${parts[2]}` }
    },
    async read(ref, run, signal): Promise<ForgeSnapshot> {
      signal.throwIfAborted()
      const endpoint = `projects/${encodeURIComponent(ref.repository)}/merge_requests/${ref.number}`
      const details = mrSchema.parse(JSON.parse(await api(run, ref, endpoint)))
      const runs = pipelines.parse(JSON.parse(await api(run, ref, `${endpoint}/pipelines`)))
      const patch = changes.parse(JSON.parse(await api(run, ref, `${endpoint}/changes`)))
      const threads = discussions.parse(JSON.parse(await api(run, ref, `${endpoint}/discussions`)))
      const latest = mrSchema.parse(JSON.parse(await api(run, ref, endpoint)))
      if (latest.sha !== details.sha || patch.diff_refs.head_sha !== details.sha) throw new ForgeError('FORGE_STALE', 'The merge-request head changed during the read. Refresh before reviewing.')
      const diff = patch.changes.map(file => `diff --git a/${file.old_path} b/${file.new_path}\n--- a/${file.old_path}\n+++ b/${file.new_path}\n${file.diff}`).join('\n')
      return { ref, title: details.title, state: details.state, draft: details.draft, head: details.sha, base: details.diff_refs.base_sha, diff,
        checks: runs.map(run => ({ name: `pipeline ${run.id}`, url: run.web_url, state: ['success', 'passed'].includes(run.status) ? 'success'
          : ['failed', 'canceled'].includes(run.status) ? 'failure' : run.status === 'skipped' ? 'skipped' : 'pending' })),
        discussions: threads.flatMap(thread => thread.notes.map(note => ({ id: thread.id, body: note.body, author: note.author?.username ?? null,
          url: null, resolved: note.resolvable === true ? note.resolved ?? false : null }))),
      }
    },
    async write() { throw new ForgeError('FORGE_UNSUPPORTED', 'This provider does not yet admit external writes.') },
  }
  ctx.forge.register(provider)
}
