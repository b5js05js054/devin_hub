/** Client-safe values of the owner-operated MCP connection settings. */
export interface McpConnectionInput {
  /** Absolute MCP HTTP endpoint on a literal loopback address. */
  endpoint: string
  /** Public OAuth client id registered for an ephemeral loopback redirect. Empty selects anonymous access. */
  clientId: string
}

/** Catalog projection. Argument descriptions and names come from the selected server. */
export interface McpPrompt {
  name: string
  description?: string
  arguments: { name: string; description?: string; required: boolean }[]
}

/** One single-use preview of untrusted remote text. */
export interface McpPreview { id: string; text: string }

/** Scalar field requested by a remote form. */
export interface McpField {
  name: string
  type: 'string' | 'boolean' | 'number' | 'integer'
  required: boolean
  choices?: string[]
  min?: number
  max?: number
}

/** One transient user question from the current server. */
export interface McpQuestion { id: string; message: string; fields: McpField[] }

/** Current connection state shown to the operator. */
export interface McpConnectionView {
  phase: 'disconnected' | 'connecting' | 'authorization' | 'connected' | 'failed'
  generation: number
  endpoint: string
  clientId: string
  authorizationUrl?: string
  /** Increases whenever the server announces a changed template catalog. */
  promptRevision: number
  prompts: boolean
  root?: string
  question?: McpQuestion
  taskList?: boolean
  taskCancel?: boolean
  subscriptions?: boolean
  subscription?: { uri: string; updates: number }
}
