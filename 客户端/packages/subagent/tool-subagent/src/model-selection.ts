/** Compatibility imports for the shared delegation route selection implementation. */
export {
  AllowedModelRouteSchema,
  assertAllowedModelRoutes,
  assertAllowedModelSelection,
  hasConfiguredLlmSelection,
  hasDelegationModelRequest,
  modelRouteKey,
  preflightChildLlmRoute,
  requestedAgentOptions,
} from '@deepseek-ai/dsh-subagent/internal'
export type {
  AllowedModelRoute,
  DelegationModelRequest,
  ModelSelectionPolicy,
} from '@deepseek-ai/dsh-subagent/internal'
