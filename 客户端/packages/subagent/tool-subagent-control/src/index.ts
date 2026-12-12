/**
 * The globally named `send_message` and `interrupt_agent` tools: thin
 * model-facing adapters over `ctx.subagents.sendMessage()` and
 * `ctx.subagents.interrupt()`. They perform no lifecycle routing of their own —
 * residency, cold resume, and interrupt authorization belong to the subagent
 * service — and they live apart from the provider-bound
 * `@deepseek-ai/dsh-tool-subagent` instances so multiple delegation tools share
 * one control API.
 * @module @deepseek-ai/dsh-tool-subagent-control
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { markAdjacentAgentSendMessageTool } from '@deepseek-ai/dsh-subagent/internal'
import { registerWaitAgent } from './wait-agent.ts'

export const name = 'tool-subagent-control'
export const inject = ['tools', 'subagents', 'agents']

/**
 * Register the `send_message` and `interrupt_agent` tools.
 * @param ctx - context carrying the tool registry and subagent service.
 */
export function apply(ctx: Context): void {
  registerWaitAgent(ctx)
  ctx.inject(['systemPrompt'], (scope) => {
    scope.systemPrompt.context({
      name: 'subagent:tree-identity',
      order: scope.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
      text: ({ agent }) => {
        if (agent === undefined) return ''
        try {
          const names = ctx.subagents.namesOf(agent)
          return `Your collaboration-tree name is ${JSON.stringify(names.self)}. `
            + (names.parent === undefined ? 'You are its root agent (lead).'
              : `Your direct parent is ${JSON.stringify(names.parent)}; the root is lead.`)
            + ' Use list_agents({ scope: "tree" }) to find root-relative paths, then send_message({ agent: "<path>", message: "..." }).'
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'SHARED_BUDGET_ROOT') return ''
          throw error
        }
      },
    })
  })
  ctx.tools.register(markAdjacentAgentSendMessageTool(defineTool({
    name: 'send_message',
    description:
      'Send a message to an agent. A working agent receives it at its next step; an idle agent starts a new turn with it. '
      + 'Returns delivery confirmation, not the agent\'s answer.',
    parameters: {
      agent: { type: 'string', description: 'Another agent’s root-relative named path, or lead, as shown by list_agents.' },
      agent_id: {
        type: 'string',
        description: 'Legacy Session id of another agent in your tree; prefer agent for named paths.',
      },
      message: {
        type: 'string',
        required: true,
        description: 'The message to deliver to the agent.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          messageId: { type: 'string', required: true },
        },
      },
      render: (args, _value) => [{
        type: 'text',
        text: `message delivered to agent ${args.agent ?? args.agent_id}`,
      }],
    },
    async execute(args, exec) {
      const sender = exec.agent
      if (!sender) {
        throw new Error('send_message requires a calling agent (exec.agent was undefined)')
      }
      const message: ContentBlock[] = [{ type: 'text', text: args.message }]
      const messageId = await ctx.subagents.sendMessage(
        sender,
        await ctx.subagents.resolveName(sender, args.agent ?? args.agent_id ?? '', exec.signal),
        message,
        { signal: exec.signal },
      )
      return { messageId }
    },
  })))

  ctx.tools.register(defineTool({
    name: 'interrupt_agent',
    description:
      'Ask a subagent to stop its current work. This call returns without waiting for it to stop. '
      + 'You can continue a local direct child\'s conversation later with send_message. '
      + 'External executions stop permanently and cannot receive follow-ups. Subagents it started will keep running.',
    parameters: {
      agent: { type: 'string', description: 'Full path of a descendant created under you, as shown by list_agents.' },
      agent_id: {
        type: 'string',
        description: 'Legacy Session id of a descendant; prefer agent for its full named tree path.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          accepted: { type: 'boolean', required: true },
        },
      },
      render: (args, _value) => [{
        type: 'text',
        text: `interrupt requested for agent ${args.agent ?? args.agent_id}`,
      }],
    },
    async execute(args, exec) {
      const caller = exec.agent
      if (!caller) {
        // Ancestor authority requires an exact live calling agent.
        throw new Error('interrupt_agent requires a calling agent (exec.agent was undefined)')
      }
      // The service authorizes the exact live caller against the target's
      // recorded lineage; the tool adds no authority of its own.
      const target = await ctx.subagents.resolveName(caller, args.agent ?? args.agent_id ?? '', exec.signal)
      ctx.subagents.interrupt(target, { kind: 'ancestor', agent: caller })
      return Promise.resolve({ accepted: true })
    },
  }))
}
