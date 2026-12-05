/** One-shot human inspection application mounted by the CLI overlay. */
import { parseArgs } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-cmdline'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { readWorkspaceMatch, searchWorkspaceMessages, workspaceUsage, type SessionUsageRequest } from '@deepseek-ai/dsh-api-session-controller'

/** Cordis plugin name for the explicit one-shot profile entry. */
export const name = 'session-insights-cli'
/** Wait for the launcher and base services before consuming argv. */
export const inject = ['cmdlineArgs', 'appReady', 'appExit', 'sessionQuery', 'tokenMeter', 'remoteAccess', 'workspaceRegistry']

const help = [
  'usage <session-id> [--group project|model|expert|day] [--all-projects]',
  'search <session-id> <phrase> [--role user|assistant] [--from <ms>] [--to <ms>]',
  'read <workspace-session-id> <result-session-id> <message-seq>',
  'rebuild <session-id>',
  '--lang en|zh  --json',
].join('\n')

/** Run the addressed workspace operation once after the profile commits startup.
 * @param ctx - application services provided by the selected dsh profile.
 */
export function apply(ctx: Context): void {
  const ready = ctx.get('appReady')!
  const exit = ctx.get('appExit')!
  const args = [...ctx.get('cmdlineArgs')!.get()]
  const controller = new AbortController()
  ctx.effect(() => () => controller.abort(), 'session insights: cancel')
  ctx.effect(() => ready.onReady(() => {
    run(ctx, args, controller.signal).then(() => exit(0), (error: unknown) => {
      if (controller.signal.aborted) return
      process.stderr.write(String(error) + '\n')
      exit(1)
    })
  }), 'session insights: run')
}

async function run(ctx: Context, args: string[], signal: AbortSignal): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, lang: { type: 'string', default: 'en' },
    group: { type: 'string', default: 'project' }, 'all-projects': { type: 'boolean' }, role: { type: 'string' },
    from: { type: 'string' }, to: { type: 'string' },
  } })
  if (values.help) { process.stdout.write(help + '\n'); return }
  const [command, target, phrase] = positionals
  const zh = values.lang === 'zh'
  if (!target || (!zh && values.lang !== 'en')) throw new Error(help)
  const sessionId = target as SessionId
  const write = (data: object, text: string): void => { process.stdout.write((values.json ? JSON.stringify(data) : text) + '\n') }
  switch (command) {
    case 'usage': {
      const groupBy = values.group
      if (positionals.length !== 2 || (groupBy !== 'project' && groupBy !== 'model' && groupBy !== 'expert' && groupBy !== 'day')) throw new Error(help)
      const request: SessionUsageRequest = { sessionId, groupBy, scope: values['all-projects'] ? 'all-projects' : 'workspace' }
      const report = await workspaceUsage(ctx, request, signal)
      const unknown = zh ? '未知' : 'Unknown'
      const header = zh ? '分组\t已报告 Token\t已报告回合\t未知用量回合\t估算 USD\t未定价回合\t价格版本' : 'Group\tReported tokens\tReported turns\tUnknown turns\tEstimated USD\tUnpriced turns\tPrice versions'
      write(report, [header, ...report.rows.map(row => [row.label ?? unknown, row.knownTokens ?? unknown, row.reportedTurns,
        row.unknownTurns, row.estimatedUsd ?? unknown, row.unpricedTurns, row.estimatesByVersion.map(rate => `${rate.provider}/${rate.model} ${rate.version} USD ${rate.estimatedUsd}`).join(', ') || unknown].join('\t')),
      zh ? '供应商实付金额未知。账户账单未关联会话。' : 'Provider charge unknown. Account invoices have no session attribution.'].join('\n'))
      return
    }
    case 'search': {
      const { role } = values
      if (positionals.length !== 3 || !phrase || (role !== undefined && role !== 'user' && role !== 'assistant')) throw new Error(help)
      const result = await searchWorkspaceMessages(ctx, { sessionId, query: phrase, ...role === undefined ? {} : { role },
        ...values.from === undefined ? {} : { from: Number(values.from) }, ...values.to === undefined ? {} : { to: Number(values.to) },
      }, signal, process.cwd())
      const lines = result.items.map(hit => [hit.sessionId, '#' + String(hit.seq), hit.role, hit.snippet].join('\t'))
      if (result.hasMore) lines.push(zh ? '请缩小搜索范围。' : 'Narrow the search for more matches.')
      if (lines.length === 0) lines.push(result.disabled ? (zh ? '消息索引已关闭。' : 'Message index is disabled.') : (zh ? '未找到消息。' : 'No matching messages.'))
      write(result, lines.join('\n'))
      return
    }
    case 'read': {
      const seq = Number(positionals[3])
      if (positionals.length !== 4 || !phrase || !Number.isSafeInteger(seq) || seq < 0) throw new Error(help)
      const text = await readWorkspaceMatch(ctx, { sessionId, targetId: phrase as SessionId, seq: seq as SessionSeq }, signal, process.cwd())
      write({ sessionId: phrase, seq, text }, text)
      return
    }
    case 'rebuild': {
      if (positionals.length !== 2) throw new Error(help)
      const index = ctx.get('sessionMessageIndex')
      if (!index) throw new Error(zh ? '消息索引已关闭。' : 'Message index is disabled.')
      using anchor = await ctx.sessionQuery.observeSession(sessionId, { signal, projectionMode: 'none' })
      if (!anchor.header.cwd) throw new Error(zh ? '工作区不可用。' : 'Workspace unavailable.')
      await index.rebuild(signal)
      write({ rebuilt: true }, zh ? '消息索引已重建。' : 'Message index rebuilt.')
      return
    }
    default: throw new Error(help)
  }
}
