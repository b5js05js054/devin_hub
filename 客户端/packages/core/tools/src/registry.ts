/** Composable tool definitions and explicit root availability failures. @module */
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { ToolDefinition } from './index.ts'

/** Live tool definitions contributed by a provider or composed as callable entries. */
export interface ToolRegistry {
  /** Optional presentation selected by an explicit root; omitted preserves the current mode. */
  readonly mode?: 'native' | 'ptc'
  /** @param tool - Validated tool definition. @returns Its exact registration disposer. */
  register(tool: ToolDefinition): () => void
  /** @param registry - Live source retaining ownership. @returns Its exact inclusion disposer. */
  include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void
  /**
   * @param name - Tool name.
   * @param scope - Viewing Agent or preset; omitted reads the catalog.
   * @returns The visible definition, or undefined.
   */
  get(name: string, scope?: ScopeKey): ToolDefinition | undefined
  /**
   * @param scope - Viewing Agent or preset; omitted reads the catalog.
   * @returns Definitions in registration order.
   */
  getAll(scope?: ScopeKey): readonly ToolDefinition[]
}

/** Conflicting definitions or a cyclic inclusion prevent unambiguous tool dispatch. */
export class ToolCompositionError extends HarnessError {
  constructor(message: string) { super(message, 'INVALID_TOOL_COMPOSITION'); this.name = 'ToolCompositionError' }
}

/** An explicitly selected root was unloaded; legacy presentation must not receive its calls. */
export class ToolRegistryUnavailableError extends HarnessError {
  constructor() {
    super('The selected tool registry is unavailable. Reload its native or PTC registry before running tools.', 'TOOL_REGISTRY_UNAVAILABLE')
    this.name = 'ToolRegistryUnavailableError'
  }
}
