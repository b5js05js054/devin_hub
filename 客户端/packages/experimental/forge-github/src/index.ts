/** GitHub and explicitly configured Enterprise hosts, read through the user's existing gh credentials. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { ForgeError } from '@deepseek-ai/dsh-experimental-forge'
import type { ForgeProvider, ForgeRef, ForgeRunner, ForgeSnapshot } from '@deepseek-ai/dsh-experimental-forge'

/** Cordis plugin identifier. */
export const name = 'forge-github'
/** Required provider-neutral registry. */
export const inject = ['forge']
/** Literal gh argv prefix and explicitly trusted code-host names. */
export interface Config { command: string[]; hosts: string[] }
/** Deployment configuration; loading never runs a command or signs in. */
export const Config: schema<Config> = schema.object({ command: schema.array(schema.string()).default(['gh']), hosts: schema.array(schema.string()).default(['github.com']) })

const commit = z.string().regex(/^[0-9a-f]{40,64}$/u)
const pull = z.object({ number: z.number().int().positive(), title: z.string(), state: z.string(), draft: z.boolean(), html_url: z.string().url(),
  head: z.object({ sha: commit, ref: z.string() }), base: z.object({ sha: commit, ref: z.string() }) })
const checks = z.object({ check_runs: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable(), html_url: z.string().nullable() })) })
const comments = z.array(z.object({ id: z.number(), body: z.string(), user: z.object({ login: z.string() }).nullable(), html_url: z.string().nullable() }))

/**
 * Contribute GitHub PR status, checks, patch and discussion reads.
 * @param ctx - registration owner with the policy-enforced command runner.
 * @param config - CLI prefix and served hosts.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.command.length === 0 || config.command.some(arg => arg.length === 0)) throw new TypeError('forge-github command must be a nonempty argv.')
  if (config.hosts.length === 0 || config.hosts.some(host => !/^[a-z0-9][a-z0-9.-]*$/u.test(host))) throw new TypeError('forge-github hosts must be lowercase DNS names.')
  const api = async (run: ForgeRunner, ref: ForgeRef, endpoint: string, headers: readonly string[] = []): Promise<string> => {
    const result = await run([config.command[0]!, ...config.command.slice(1), 'api', '--hostname', ref.host, '--method', 'GET', endpoint,
      ...headers.flatMap(header => ['--header', header])])
    return result.stdout
  }
  const provider: ForgeProvider = {
    id: 'github', label: 'GitHub', hosts: [...config.hosts],
    parse(value) {
      let url: URL
      try { url = new URL(value) } catch (_invalidUrl) { return undefined }
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '' || !config.hosts.includes(url.hostname)) return undefined
      const parts = new RegExp('^/([^/]+)/([^/]+)/pull/([1-9][0-9]*)/?$', 'u').exec(url.pathname)
      if (parts === null || !Number.isSafeInteger(Number(parts[3]))) return undefined
      return { forge: 'github', host: url.hostname, repository: `${parts[1]}/${parts[2]}`, number: Number(parts[3]),
        url: `https://${url.hostname}/${parts[1]}/${parts[2]}/pull/${parts[3]}` }
    },
    async read(ref, run, signal): Promise<ForgeSnapshot> {
      signal.throwIfAborted()
      const repo = `repos/${ref.repository.split('/').map(encodeURIComponent).join('/')}`
      const endpoint = `${repo}/pulls/${ref.number}`
      const details = pull.parse(JSON.parse(await api(run, ref, endpoint)))
      const runs = checks.parse(JSON.parse(await api(run, ref, `${repo}/commits/${details.head.sha}/check-runs`)))
      const diff = await api(run, ref, endpoint, ['Accept: application/vnd.github.v3.diff'])
      const notes = comments.parse(JSON.parse(await api(run, ref, `${endpoint}/comments`)))
      const latest = pull.parse(JSON.parse(await api(run, ref, endpoint)))
      if (latest.head.sha !== details.head.sha) throw new ForgeError('FORGE_STALE', 'The pull-request head changed during the read. Refresh before reviewing.')
      return { ref, title: details.title, state: details.state, draft: details.draft, head: details.head.sha, base: details.base.sha, diff,
        checks: runs.check_runs.map(check => ({ name: check.name, url: check.html_url, state: check.status !== 'completed' ? 'pending'
          : check.conclusion === 'success' || check.conclusion === 'neutral' ? 'success'
            : check.conclusion === 'skipped' ? 'skipped' : 'failure' })),
        discussions: notes.map(note => ({ id: String(note.id), body: note.body, author: note.user?.login ?? null, url: note.html_url, resolved: null })),
      }
    },
    async write() { throw new ForgeError('FORGE_UNSUPPORTED', 'This provider does not yet admit external writes.') },
  }
  ctx.forge.register(provider)
}
