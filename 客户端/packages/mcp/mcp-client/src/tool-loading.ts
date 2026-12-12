/** Per-server on-demand loading without moving tools outside inherited permission filters. */
import type { Context } from '@deepseek-ai/cordis'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { defineTool, type ToolDefinition, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { publicToolName, type ToolDisposers } from './tools.ts'

/** Owns one server's current offer and exact-Agent selections for its plugin lifetime. */
export class McpToolLoader {
  readonly name: string
  private readonly tool: ToolDefinition
  private offered: ReadonlyMap<string, ToolDefinition> = new Map()
  private readonly selected = new WeakMap<ScopeKey, Set<string>>()
  private readonly pending = new WeakMap<Readonly<ToolExecution>, { offered: ReadonlyMap<string, ToolDefinition>; names: string[]; value: string }>()

  constructor(private readonly ctx: Context, private readonly serverName: string) {
    this.name = publicToolName(serverName, 'load_tools')
    ctx.inject(['systemPrompt'], (inner) => {
      inner.systemPrompt.section({ name: `mcp:${serverName}:tools`,
        order: inner.systemPrompt.getSectionOrder('MCP_SERVERS'), interpolate: false,
        text: ({ scope }) => this.catalog(scope),
      })
    })
    this.tool = defineTool({
      name: this.name,
      description: `Load tools from MCP server ${serverName} for your Agent only. Use raw tool names from its on-demand catalog.`,
      parameters: { tools: { type: 'array', items: { type: 'string' }, required: true } },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async ({ tools }, exec) => {
        const agent = exec.agent
        if (agent === undefined || this.ctx.tools.get(this.name, agent) !== this.tool) throw new Error('MCP tool loader is unavailable for this Agent')
        if (tools.length === 0) throw new Error('Select at least one MCP tool')
        const names = [...new Set(tools)]
        for (const name of names) {
          const definition = this.offered.get(name)
          if (definition === undefined || !this.ctx.tools.isAdmitted(definition.name, agent)) throw new Error(`MCP tool is not available: ${name}`)
        }
        const value = `Loaded: ${names.map(name => this.offered.get(name)!.name).join(', ')}.`
        this.pending.set(exec, { offered: this.offered, names, value })
        return value
      },
    })
    this.tool.finalizeContent = (exec, result) => {
      const pending = this.pending.get(exec)
      this.pending.delete(exec)
      if (pending === undefined || result.isError || result.value !== pending.value || exec.signal.aborted) return undefined
      const agent = exec.agent
      if (agent === undefined || this.offered !== pending.offered || this.ctx.tools.get(this.name, agent) !== this.tool) throw new Error('MCP tools changed before loading completed; retry')
      for (const name of pending.names) {
        if (!this.ctx.tools.isAdmitted(this.offered.get(name)!.name, agent)) throw new Error('MCP tool permission changed; retry')
      }
      let selected = this.selected.get(agent)
      if (selected === undefined) this.selected.set(agent, selected = new Set())
      for (const name of pending.names) selected.add(name)
      return undefined
    }
  }

  /**
   * Read the current raw-name catalog after inherited permissions.
   * @param scope - exact requesting Agent; absent means no on-demand catalog.
   * @returns attributed tool names and first-line summaries, or empty text when unavailable.
   */
  catalog(scope: ScopeKey | undefined): string {
    if (scope === undefined || this.ctx.tools.get(this.name, scope) !== this.tool) return ''
    const rows = [...this.offered].filter(([, definition]) => this.ctx.tools.isAdmitted(definition.name, scope))
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([raw, definition]) => `- ${raw}: ${definition.description.split('\n', 1)[0]?.replaceAll(/\s+/g, ' ').trim() ?? ''}`)
    return rows.length === 0 ? '' : `### On-demand tools from MCP server ${this.serverName}\n\nLoad raw names with ${this.name}.\n\n${rows.join('\n')}`
  }

  /**
   * Register one complete generation and return every withdrawal owned by it.
   * @param offered - definitions keyed by raw server name.
   * @returns the complete registration set; a failure withdraws every partial registration.
   */
  publish(offered: ReadonlyMap<string, ToolDefinition>): ToolDisposers {
    if (offered.has('load_tools')) throw new Error('MCP server tool name load_tools is reserved in on-demand mode')
    const disposers: ToolDisposers = new Map()
    try {
      disposers.set(this.name, this.ctx.tools.register(this.tool))
      for (const [raw, definition] of offered) {
        disposers.set(definition.name, this.ctx.tools.register(definition, {
          available: scope => scope !== undefined && this.offered === offered
            && this.selected.get(scope)?.has(raw) === true && this.ctx.tools.isAdmitted(this.name, scope),
        }))
      }
      this.offered = offered
      disposers.set('offer', () => { if (this.offered === offered) this.offered = new Map() })
      return disposers
    } catch (error) {
      for (const dispose of disposers.values()) dispose()
      throw error
    }
  }
}
