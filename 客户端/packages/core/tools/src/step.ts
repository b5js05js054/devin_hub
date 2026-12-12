/** Immutable tool definitions declared by one model step. @module */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { deepFreeze, snapshotJsonValue } from '@deepseek-ai/dsh-util-values'
import type { ToolDefinition } from './index.ts'
import type { ToolRegistry } from './registry.ts'
import { resolveToolList } from './entries.ts'

/** A registry may expose program bindings separately from its directly callable entries. */
export interface ToolStepSource extends Pick<ToolRegistry, 'getAll'> {
  /** @param scope - Viewing Agent. @returns Its active program bindings. */
  bindings?(scope?: ScopeKey): readonly ToolDefinition[]
}

/**
 * Capture JSON metadata and callback references without freezing the provider-owned definition.
 * @param definition - Provider-owned registration currently admitted to the step.
 * @returns Detached metadata and captured callbacks in one frozen definition.
 */
export function snapshotDefinition(definition: ToolDefinition): ToolDefinition {
  const parameters = snapshotJsonValue(definition.parameters)
  const schema = snapshotJsonValue(definition.output.schema)
  if (parameters === undefined || schema === undefined) throw new TypeError(`tool "${definition.name}" schemas must be lossless JSON`)
  return deepFreeze({ ...definition, parameters, output: { ...definition.output, schema },
    ...definition.deniedWith === undefined ? {} : { deniedWith: [...definition.deniedWith] },
  })
}

/**
 * Declarations and program bindings for one Agent model step. Added or replaced definitions
 * wait until the next step. Current admission still rejects removed, withdrawn or restricted tools.
 * JSON metadata and callback references are captured independently of the live registrations.
 */
export class ToolStep {
  private readonly direct = new Map<string, { original: ToolDefinition; frozen: ToolDefinition }>()
  private readonly nested = new Map<string, { original: ToolDefinition; frozen: ToolDefinition }>()

  private constructor(readonly agent: Agent, direct: readonly ToolDefinition[], bindings: readonly ToolDefinition[]) {
    for (const original of direct) this.direct.set(original.name, { original, frozen: snapshotDefinition(original) })
    for (const original of bindings) this.nested.set(original.name, { original, frozen: snapshotDefinition(original) })
  }

  /**
   * @param tools - Registry offering root entries and optional program bindings.
   * @param agent - Exact step owner.
   * @returns Its immutable declarations.
   */
  static capture(tools: ToolStepSource, agent: Agent): ToolStep {
    const direct = resolveToolList(tools.getAll(agent))
    return new ToolStep(agent, direct, resolveToolList(tools.bindings?.(agent) ?? direct))
  }

  /** Frozen directly callable definitions, in declaration order. */
  get declarations(): readonly ToolDefinition[] { return Object.freeze([...this.direct.values()].map(entry => entry.frozen)) }
  /** Frozen program bindings, including only tools active when this step was captured. */
  get bindingDeclarations(): readonly ToolDefinition[] { return Object.freeze([...this.nested.values()].map(entry => entry.frozen)) }

  /**
   * @param definition - Current or frozen entry.
   * @returns Whether this step declared the exact entry.
   */
  declares(definition: ToolDefinition): boolean {
    const entry = this.direct.get(definition.name)
    return entry?.original === definition || entry?.frozen === definition
  }

  /**
   * @param name - Invoked entry or program binding.
   * @param current - Currently admitted definition; undefined means withdrawn.
   * @param agent - Exact calling Agent.
   * @param nested - Whether the invocation belongs to a program.
   * @returns Frozen definition, or undefined for undeclared, replaced or withdrawn tools or another Agent.
   */
  resolve(name: string, current: ToolDefinition | undefined, agent: Agent | undefined, nested: boolean = false): ToolDefinition | undefined {
    if (agent !== this.agent || current === undefined) return undefined
    const entry = (nested ? this.nested : this.direct).get(name)
    return entry?.original === current ? entry.frozen : undefined
  }
}
