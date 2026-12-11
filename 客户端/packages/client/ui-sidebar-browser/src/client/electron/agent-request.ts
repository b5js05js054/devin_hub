/** Session-scoped Remote waterfall consumer for the Desktop same-page guest. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { AgentBrowserOutcome } from '@deepseek-ai/dsh-browser-use'
import type { DesktopBrowserBridge, DesktopBrowserRequestId } from '../../types.ts'

/** Mount browser request routing and await its cancelled operations at disposal. @param ctx - Client plugin scope. @param desktop - origin-scoped bridge. */
export function mountAgentBrowser(ctx: Context, desktop: DesktopBrowserBridge): void {
  const runAgent = desktop.runAgent
  const cancelAgent = desktop.cancelAgent
  if (runAgent === undefined || cancelAgent === undefined) return
  const lifetime = new AbortController()
  const pending = new Set<Promise<AgentBrowserOutcome>>()
  const failed = (commands: readonly (readonly string[])[], error: string): AgentBrowserOutcome => ({
    kind: 'handled', output: { results: [{ command: [...(commands[0] ?? [])], success: false, error }], skipped: Math.max(0, commands.length - 1), files: [] },
  })
  ctx.effect(() => {
    const remove = ctx.remote.$on('browser/request', async function (request, next) {
      const sessionId = ctx.sessions.scopeOf(this)
      if (sessionId === undefined || sessionId !== request.sessionId || request.agent !== this
        || ctx.sessions.sessionOf(this) === undefined) return failed(request.commands, 'The browser request does not belong to this Session.')
      const signal = AbortSignal.any([lifetime.signal, request.signal])
      if (signal.aborted) return failed(request.commands, 'Agent browser request cancelled.')
      const requestId = crypto.randomUUID() as DesktopBrowserRequestId
      const running = runAgent.call(desktop, sessionId, requestId, request.commands)
      let cancelling: Promise<void> | undefined
      const cancel = (): void => {
        cancelling ??= cancelAgent.call(desktop, requestId)
        void cancelling.catch(() => { /* The operation awaits and reports cancellation failure. */ })
      }
      signal.addEventListener('abort', cancel, { once: true })
      if (signal.aborted) cancel()
      const operation = (async () => {
        try { return await running }
        finally {
          signal.removeEventListener('abort', cancel)
          await cancelling
        }
      })()
      pending.add(operation)
      try {
        const outcome = await operation
        if (signal.aborted) return failed(request.commands, 'Agent browser request cancelled.')
        return outcome.kind === 'unbound' ? await next() : outcome
      } catch (error) {
        return failed(request.commands, signal.aborted ? 'Agent browser request cancelled.' : error instanceof Error ? error.message : 'The same-page browser request failed.')
      } finally { pending.delete(operation) }
    })
    return async () => {
      remove(); lifetime.abort(new Error('Browser plugin unloaded'))
      await Promise.allSettled(pending)
    }
  }, 'ui-sidebar-browser: same-page Agent requests')
}
