/** Opt-in browser-visible Agent terminal backend and read-only user terminal tools. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-terminal-controller'
import type {} from '@deepseek-ai/dsh-terminal'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TextRetainer } from '@deepseek-ai/dsh-output-retention'
import { PanelBackend } from './backend.ts'
import { type Config, validateConfig } from './config.ts'

export { Config } from './config.ts'

/** Cordis plugin name. */
export const name = 'terminal-panel'
/** Registry services required independently of the optional browser controller. */
export const inject = ['tools', 'terminals', 'executionWorlds']

function owner(agent: Agent | undefined): Agent {
  if (agent === undefined || agent.session.header.origin === 'subagent') throw new Error('User terminal reads require the main conversation Agent.')
  return agent
}

/**
 * Register the visible backend and read-only observations while the browser controller is available.
 * @param ctx - context owning registrations and their disposal.
 * @param config - backend timing, screen dimensions and UTF-8 read bound.
 */
export function apply(ctx: Context, config: Config): void {
  validateConfig(config)
  ctx.inject(['terminalController', 'tools', 'terminals', 'executionWorlds'], (scope) => { register(scope, config) })
}

function register(ctx: Context, config: Config): void {
  const backend = new PanelBackend(ctx, config)
  ctx.terminals.registerBackend(backend)
  ctx.effect(() => () => backend.dispose(), 'terminal-panel.backend')
  const render = (value: unknown): { type: 'text'; text: string }[] => {
    const text = JSON.stringify(value)
    if (Buffer.byteLength(text, 'utf8') <= config.maxReadBytes) return [{ type: 'text', text }]
    const marker = '\n[output truncated]'
    const retainer = new TextRetainer({ kind: 'head', maxBytes: config.maxReadBytes - Buffer.byteLength(marker) })
    retainer.push(text)
    return [{ type: 'text', text: retainer.finish().text + marker }]
  }
  ctx.tools.register(defineTool({
    name: 'user_terminal_list', description: 'List user-controlled terminals beside this conversation. Runs nothing and grants no input control.',
    parameters: {}, output: { schema: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
      id: { type: 'string', required: true }, title: { type: 'string', required: true }, cwd: { type: 'string', required: true },
    } } }, render: (_args, result) => render(result) },
    async execute(_args, exec) {
      const agent = owner(exec.agent)
      return Promise.resolve(ctx.terminalController.list(agent.id).filter(info => info.control !== 'agent')
        .map(info => ({ id: info.id, title: info.title, cwd: info.cwd })))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'user_terminal_read', description: 'Read rendered text from a user-controlled terminal. Sends no input, resize, signal or close.',
    parameters: { id: { type: 'string', required: true }, lines: { type: 'integer' }, offset: { type: 'integer' } },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      text: { type: 'string', required: true }, totalLines: { type: 'integer', required: true }, lineBegin: { type: 'integer', required: true },
      lineEnd: { type: 'integer', required: true }, truncated: { type: 'boolean', required: true },
    } }, render: (_args, result) => render(result) },
    async execute(args: { id: string; lines?: number; offset?: number }, exec) {
      const agent = owner(exec.agent)
      const info = ctx.terminalController.list(agent.id).find(info => info.id === args.id && info.control !== 'agent')
      if (info === undefined) throw new Error('User terminal is unavailable in this conversation.')
      return Promise.resolve(ctx.terminalController.readScreen(agent, info.id, {
        offset: args.offset ?? 0, count: args.lines ?? 500, maxBytes: config.maxReadBytes,
      }))
    },
  }))
}
