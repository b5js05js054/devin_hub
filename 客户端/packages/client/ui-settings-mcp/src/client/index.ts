/** User-operated MCP connections in Web Settings. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { Panel, type Actions } from './Panel.tsx'
import { ConnectionStatus } from './status.ts'
import { en, zh, type Copy } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'settings.mcp': Copy }
}

/** The Remote namespace and retained Sessions back the settings controls. */
export const inject = ['remote', 'remote.mcpConnections', 'locale', 'slots', 'sessions']

async function value<T>(result: Promise<RemoteResult<T>>): Promise<T> {
  const answer = await result
  if (!answer.ok) throw new Error(answer.error.code)
  return answer.value
}

/** Register the settings section and its localized controls.
 * @param ctx Client plugin context.
 */
export function apply(ctx: Context) {
  const ns = 'settings.mcp'
  const t = ctx.locale.bind(ns)
  ctx.effect(() => ctx.locale.register(ns, { en, zh }), 'ui-settings-mcp: dictionaries')
  const remote = ctx.remote.mcpConnections
  const status = new ConnectionStatus(() => value(remote.status()))
  const actions: Actions = {
    hooks: { connectionStatus: status }, refresh: status.refresh,
    connect: (input, signal) => value(remote.connect(input, signal)),
    disconnect: gen => value(remote.disconnect(gen)), revoke: gen => value(remote.revoke(gen)),
    root: (gen, id) => value(remote.root(gen, id)),
    answer: (gen, id, action, values) => value(remote.answer(gen, id, action, values)),
    resources: (gen, signal) => value(remote.resources(gen, signal)),
    subscribe: (gen, uri, enabled, signal) => value(remote.subscribe(gen, uri, enabled, signal)),
    tasks: (gen, signal) => value(remote.tasks(gen, signal)),
    cancelTask: (gen, id, signal) => value(remote.cancelTask(gen, id, signal)),
    list: (gen, signal) => value(remote.prompts(gen, signal)),
    preview: (gen, name, args, signal) => value(remote.preview(gen, name, args, signal)),
    add: async (gen, id, destination, signal) => {
      const binding = ctx.sessions.binding(destination)
      const retained = () => (ctx.sessions.retainInfo(destination).getSnapshot().retainedBy.mainView ?? 0) > 0
      if (!binding || !retained()) throw new Error('session-unavailable')
      const text = await value(remote.confirm(gen, id))
      signal.throwIfAborted()
      if (ctx.sessions.binding(destination) !== binding || !retained()) throw new Error('session-unavailable')
      await value(binding.session.prompt([{ type: 'text', text }], 'queue', signal))
    },
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'mcp', order: 45, label: () => t('title'), locale: ns, inject: () => actions,
  }, Panel))
}
