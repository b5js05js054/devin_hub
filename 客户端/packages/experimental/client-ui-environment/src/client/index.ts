/** Optional header selector over its own generated Remote contribution; no automatic provider connection. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import remote from '@deepseek-ai/dsh-experimental-client-ui-environment/remote'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { EnvironmentInjected } from './face.ts'
import { EnvironmentSelector } from './EnvironmentSelector.tsx'
import { en, zh } from './locales.ts'

/** Required browser services; this plugin mounts its own generated namespace. */
export const inject = ['remote', 'remoteAccess', 'slots', 'locale']

/**
 * Mount the generated namespace and register only while the actual header declaration is live.
 * @param ctx - browser plugin context.
 * @returns disposer withdrawing the UI and pending requests before its Remote methods.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.environmentOption', ...inject.slice(1)], registerHeader)
  try { await ui } catch (error) { await ui.dispose(); await unmount(); throw error }
  return async () => { await ui.dispose(); await unmount() }
}

function registerHeader(ctx: Context): () => Promise<void> {
  const lifetime = new AbortController()
  const operations = new Set<Promise<unknown>>()
  ctx.effect(() => ctx.locale.register('environmentSelector', { en, zh }), 'environment-selector.locale')
  const track = <T>(signal: AbortSignal, run: (control: AbortSignal) => Promise<T>): Promise<T> => {
    const control = AbortSignal.any([signal, lifetime.signal])
    control.throwIfAborted()
    const task = run(control)
    operations.add(task)
    return task.finally(() => operations.delete(task))
  }
  const allowed = (sessionId: SessionId): void => {
    if (!ctx.remoteAccess.source('global', '', 'environmentOption/list').getSnapshot()
      || !ctx.remoteAccess.source('session', sessionId, 'environmentOption/current').getSnapshot()
      || !ctx.remoteAccess.source('session', sessionId, 'environmentOption/setSelection').getSnapshot()) {
      throw new RemoteError('environmentOption/owner-only', 'Only the Host owner may select execution environments.', {})
    }
  }
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'execution-environment', order: -10, locale: 'environmentSelector',
    inject: (sessionId: SessionId): EnvironmentInjected => ({
      load: signal => track(signal, async (control) => {
        allowed(sessionId)
        const [hosts, current] = await Promise.all([
          ctx.remote.environmentOption.list(control), ctx.remote.environmentOption.current(sessionId, control),
        ])
        return { hosts, current }
      }),
      select: (selection, signal) => track(signal, (control) => {
        allowed(sessionId)
        return ctx.remote.environmentOption.setSelection(sessionId, selection, control)
      }),
    }),
  }, EnvironmentSelector))
  return async () => {
    lifetime.abort(new Error('Environment selector unloaded'))
    await Promise.allSettled(operations)
  }
}
