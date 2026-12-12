/** Per-composition discovery of current, scope-admitted registrations. */
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { defineTool } from './schema.ts'
import type { ToolDefinition, ToolExecution } from './index.ts'

/** Each registration has its own identity, including re-registration of the same definition. */
export interface ToolRegistration {
  readonly definition: ToolDefinition
  readonly deferred: boolean
  /** Registration-owned availability checked after scope restrictions and before discovery. */
  readonly available?: (scope: ScopeKey | undefined) => boolean
}

/** The tool inspects registrations and changes which schemas one Agent receives. */
export const DISCOVERY_NAME = 'tool_discovery'

/** Bounded model-facing search results. Tool descriptions are searchable but stay out of results. */
const MAX_MATCHES = 10

/** Owned by one configured presentation. Activations expire with their registration, Agent or presentation. */
export class ToolDiscovery {
  readonly definition: ToolDefinition
  private readonly selected = new WeakMap<ToolRegistration, WeakSet<ScopeKey>>()

  constructor(
    catalog: (scope: ScopeKey) => ReadonlyMap<string, ToolRegistration>,
    onSuccess: (exec: Readonly<ToolExecution>, commit: () => void) => void,
  ) {
    this.definition = defineTool({
      name: DISCOVERY_NAME,
      description: 'Search available tools by name or description. Activate an exact name to call that tool on a later step, or revoke it to remove its declaration.',
      parameters: {
        action: { type: 'string', enum: ['search', 'activate', 'revoke'], required: true },
        query: { type: 'string', description: 'Search text, or the exact tool name to activate or revoke.', required: true },
      },
      output: {
        schema: { type: 'object', properties: {
          matches: { type: 'array', required: true, items: { type: 'object', properties: {
            name: { type: 'string', required: true }, active: { type: 'boolean', required: true },
          }, additionalProperties: false } },
          more: { type: 'boolean', required: true },
        }, additionalProperties: false },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      execute: ({ action, query }, exec) => {
        const agent = exec.agent
        if (agent === undefined) throw new Error('Tool discovery requires an Agent.')
        const entries = catalog(agent)
        const text = query.trim()
        if (!text) throw new Error('Enter search text or an exact tool name.')
        if (action === 'search') {
          const term = text.toLowerCase()
          const matches = []
          for (const [name, entry] of entries) {
            if (!name.toLowerCase().includes(term) && !entry.definition.description.toLowerCase().includes(term)) continue
            if (matches.length === MAX_MATCHES) return Promise.resolve({ matches, more: true })
            matches.push({ name, active: this.active(entry, agent) })
          }
          return Promise.resolve({ matches, more: false })
        }
        const entry = entries.get(text)
        if (entry === undefined) throw new Error('No matching tool is available. Search again.')
        const active = action === 'activate'
        onSuccess(exec, () => {
          if (catalog(agent).get(text) !== entry) throw new Error('Tool availability changed. Search again.')
          if (active) {
            let scopes = this.selected.get(entry)
            if (!scopes) this.selected.set(entry, scopes = new WeakSet())
            scopes.add(agent)
          } else {
            this.selected.get(entry)?.delete(agent)
          }
        })
        return Promise.resolve({ matches: [{ name: text, active }], more: false })
      },
    })
  }

  /**
   * @param entry - current registration for the tool name.
   * @param scope - the Agent viewing this presentation.
   * @returns whether the Agent selected this registration.
   */
  active(entry: ToolRegistration, scope: ScopeKey | undefined): boolean {
    return scope !== undefined && this.selected.get(entry)?.has(scope) === true
  }
}
