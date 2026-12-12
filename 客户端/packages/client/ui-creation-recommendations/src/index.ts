/** Host-owned creation actions; proposals never generate or install code without a click. */
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ActionCardDecision, ActionCardProposal, ActionCardResult } from '@deepseek-ai/dsh-client-ui-action-cards'
import type { ChangeResult } from '@deepseek-ai/dsh-plugin-manager'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-app-boot'
import { validateGeneratedBundle } from './generated-bundle.ts'

/** Independent Creator backend and preset; neither is selected by proposal JSON. */
export interface Config {
  /** Registered one-shot provider; its own configuration owns unsupported preset selection. */
  provider: string
  /** Independent preset used only when the provider advertises preset selection. */
  agentPreset: string
}
/** Creator route, sampled once for each admitted generation. */
export const Config = schema.object({
  provider: schema.string().min(1).default('spawn'),
  agentPreset: schema.string().min(1).default('cordis'),
})

const detailsSchema = z.object({
  slot: z.enum(['sidebar-left', 'sidebar-right', 'page']), initialContent: z.string().optional(),
})
const receiptName = z.string().regex(/^@dsh-local\/view-[a-f0-9-]+$/u)

/** Services owning admitted actions, real profile changes, and managed Creator work. */
export const inject = ['actionCards', 'pluginManager', 'agents', 'subagents', 'profileContext']

/** @param ctx - owning Host context. @param config - validated independent Creator route. */
export function apply(ctx: Context, config: Config): void {
  const cards = ctx.actionCards
  const manager = ctx.pluginManager
  const lifetime = new AbortController()
  const operations = new Map<string, Promise<void | ActionCardResult>>()
  const directoryFor = (name: string): string => join(ctx.profileContext.dir, 'created-plugins', name.slice('@dsh-local/'.length))
  const record = (agent: Agent, proposal: ActionCardProposal, phase: string, data: ActionCardDecision['data']): ActionCardResult => {
    const decision = { cardId: proposal.cardId, action: proposal.action, phase, ...data === undefined ? {} : { data } }
    cards.record(agent, decision)
    return { status: 'settled', decision }
  }
  const install = async (agent: Agent, proposal: ActionCardProposal, name: string): Promise<ActionCardResult> => {
    await validateGeneratedBundle(directoryFor(name), name)
    lifetime.signal.throwIfAborted()
    const receipt = await manager.installBundle('file:' + directoryFor(name), { enabled: true })
    const installed = (await manager.listBundles()).find(bundle => bundle.name === name)
    const confirmed = applied(receipt) && receipt.bundle === name && installed?.installed === true
      && installed.enabled && installed.availability === 'profile' && installed.error === undefined
    return record(agent, proposal, confirmed ? 'installed' : 'failed', {
      name, application: receipt.application, installed: installed?.installed === true, enabled: installed?.enabled === true,
    })
  }
  const generate = async (proposal: ActionCardProposal, payload: z.infer<typeof detailsSchema>): Promise<void> => {
    const agent = ctx.agents.requireInitiator()
    const name = '@dsh-local/view-' + randomUUID()
    const directory = directoryFor(name)
    try {
      await mkdir(directory, { recursive: true })
      lifetime.signal.throwIfAborted()
      const capabilities = ctx.subagents.getCapabilities(config.provider)
      const run = await ctx.subagents.startActivation({
        provider: config.provider, label: proposal.title, delivery: 'caller', signal: lifetime.signal,
        request: { parent: agent, cwd: directory,
          ...capabilities.agentPreset ? { agentPreset: config.agentPreset } : {},
          requiredCapabilities: { execution: 'one-shot' },
          prompt: [{ type: 'text', text: JSON.stringify({ directory, packageName: name, ...payload,
            title: proposal.title, brief: proposal.brief,
            instructions: 'Build a new plugin package in directory with packageName. Export built JavaScript and cordis.patch.yml. '
              + 'The patch may only insert uniquely named rows from this package. Do not install or activate the package.',
          }) }],
        },
      })
      const result = await run.result
      lifetime.signal.throwIfAborted()
      if (result.stopReason !== 'completed') { record(agent, proposal, 'failed', { name, reason: result.stopReason }); return }
      await install(agent, proposal, name)
    } catch (_creationFailure) {
      record(agent, proposal, 'failed', { name, reason: lifetime.signal.aborted ? 'cancelled' : 'unconfirmed' })
    }
  }
  cards.register({
    action: 'create_personalized_page',
    validate: (details) => {
      const parsed = detailsSchema.safeParse(details)
      if (!parsed.success) return undefined
      return { slot: parsed.data.slot,
        ...parsed.data.initialContent === undefined ? {} : { initialContent: parsed.data.initialContent },
      }
    },
    verbs: { create: { global: true, writes: true }, undo: { global: true, writes: true }, restore: { global: true, writes: true } },
    act: async (_agent, proposal, verb, payload) => {
      const agent = ctx.agents.requireInitiator()
      if (lifetime.signal.aborted) return { status: 'refused', reason: 'closing' }
      const key = JSON.stringify([agent.id, proposal.cardId])
      if (operations.has(key)) return { status: 'accepted' }
      const previous = cards.view(agent.session).decisions[proposal.cardId]
      if (verb === 'create') {
        if (previous !== undefined && previous.phase !== 'failed') return { status: 'settled', decision: previous }
        const parsed = detailsSchema.safeParse(payload ?? proposal.details)
        if (!parsed.success) return { status: 'refused', reason: 'invalid' }
        record(agent, proposal, 'generating', undefined)
        const operation = generate(proposal, parsed.data).finally(() => { operations.delete(key) })
        operations.set(key, operation)
        return { status: 'accepted' }
      }
      const name = receiptName.safeParse(previous?.data?.['name'])
      if (!name.success || previous === undefined) return { status: 'refused', reason: 'unavailable' }
      if (verb === 'undo' && previous.phase === 'removed' || verb === 'restore' && previous.phase === 'installed') {
        return { status: 'settled', decision: previous }
      }
      if (verb === 'undo' && previous.phase !== 'installed' || verb === 'restore' && previous.phase !== 'removed') {
        return { status: 'refused', reason: 'unavailable' }
      }
      const operation = (async (): Promise<ActionCardResult> => {
        try {
          if (verb === 'restore') return await install(agent, proposal, name.data)
          const receipt = await manager.removeBundle(name.data)
          const remaining = (await manager.listBundles()).find(bundle => bundle.name === name.data)
          const removed = applied(receipt) && remaining?.installed !== true && remaining?.enabled !== true
          return record(agent, proposal, removed ? 'removed' : 'failed', {
            name: name.data, application: receipt.application,
            installed: remaining?.installed === true, enabled: remaining?.enabled === true,
          })
        } catch (_unconfirmedMutation) {
          return record(agent, proposal, 'failed', { name: name.data, reason: 'unconfirmed' })
        }
      })().finally(() => { operations.delete(key) })
      operations.set(key, operation)
      return operation
    },
  })
  ctx.effect(() => async () => { lifetime.abort(); await Promise.allSettled(operations.values()) }, 'creation: drain actions')
}

function applied(receipt: ChangeResult): boolean {
  return receipt.application === 'applied' || receipt.application === 'restart-required'
}
