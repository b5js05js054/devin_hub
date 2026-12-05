/** Display-only projection for Settings → Plugins → Effective configuration. */
import type { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import type { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { ModelCatalog, ModelSelection, ModelSelectionProjection } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tools'
import type {
  ConfigurationModelStatus, ConfigurationPluginRow, ConfigurationPluginsStatus, ConfigurationToolsStatus,
  EffectiveConfigurationStatus, ModelStatusSource, PluginInventorySnapshot,
} from './types.ts'

type ModelSection = Pick<EffectiveConfigurationStatus, 'model' | 'modelUnavailable'>
type ToolsSection = Pick<EffectiveConfigurationStatus, 'tools' | 'toolsUnavailable'>

/** Local paths, URL credentials and query strings must not become display identities. */
function displayId(id: string | null): string | null {
  if (id === null || /^(?:https?|file|data|ssh|git|npm):/iu.test(id)) return null
  return /^@?[a-zA-Z0-9_][a-zA-Z0-9._-]*(?:[/:][a-zA-Z0-9_][a-zA-Z0-9._-]*)*$/u.test(id) ? id : null
}

interface Selection {
  value: ModelSelection
  source: ModelStatusSource
}

/** The live fold distinguishes an explicit same-value override from a consumed request. */
function sessionSelection(ctx: Context, id: SessionId, projection: ModelSelectionProjection | undefined): Selection | null | undefined {
  const session = ctx.get('sessions')?.get(id)
  if (session !== undefined) {
    const state = ctx.get('sessionProjections')?.stateOf(session, 'modelSelection')
    if (state === undefined) return undefined
    if (state.pending !== null) return { value: state.pending, source: 'selection' }
    const header = session.requestHeader()
    if (header === undefined) return null
    const { provider, model, reasoningEffort } = header.config
    return { source: 'request', value: { provider, model,
      ...reasoningEffort === undefined || header.adapterDefaults?.reasoningEffort === true ? {} : { reasoningEffort },
    } }
  }
  if (projection === undefined) return undefined
  if (projection.next === null) return null
  const { next, lastUsed } = projection
  if (lastUsed === null || next.provider !== lastUsed.provider || next.model !== lastUsed.model
    || next.reasoningEffort !== lastUsed.reasoningEffort) return { value: next, source: 'selection' }
  // The wire projection keeps the used route, but not the request header's adapter-default flag.
  return { value: next, source: 'projection' }
}

function modelStatus(catalog: ModelCatalog | undefined, selected: ModelSelection, source: ModelStatusSource): ModelSection {
  const provider = displayId(selected.provider)
  const model = displayId(selected.model)
  if (provider === null || model === null) return { model: null, modelUnavailable: 'selection-unavailable' }
  const group = catalog?.groups.find(item => item.id === provider)
  const route = group?.models.find(item => item.id === model)
  let availability: ConfigurationModelStatus['availability'] = 'available'
  if (catalog === undefined) availability = 'catalog-unavailable'
  else if (catalog.failures.some(item => item.id === provider)) availability = 'provider-failed'
  else if (group === undefined) availability = 'provider-unlisted'
  else if (route === undefined) availability = 'model-unlisted'
  const effort = source === 'projection' ? null : displayId(selected.reasoningEffort ?? route?.reasoning?.defaultEffort ?? null)
  return { model: {
    provider, model, source, availability,
    ...effort === null ? {} : { effort, effortSource: selected.reasoningEffort === undefined ? 'adapter' : source },
    ...effort !== null && selected.reasoningEffort !== undefined && route?.reasoning !== undefined
      && !route.reasoning.efforts.some(level => level.id === effort) ? { effortUnlisted: true } : {},
  } }
}

function selectedModel(ctx: Context, sessionId: SessionId | null, agent: Agent | undefined, catalog: ModelCatalog | undefined,
  projection: ModelSelectionProjection | undefined): ModelSection {
  const recorded = sessionId === null ? null : sessionSelection(ctx, sessionId, projection)
  let selection = recorded
  if (recorded === null) {
    const defaults = catalog?.default ?? ctx.get('agentDefaultModel')?.currentSelection()
    if (defaults !== undefined) selection = { value: defaults, source: 'deployment' }
  }
  const live = agent === undefined ? undefined : agentEvents(ctx, agent).waterfall('agent/current-model', {}, () => undefined)
  if (live !== undefined && (selection == null || live.provider !== selection.value.provider || live.model !== selection.value.model
    || live.reasoningEffort !== selection.value.reasoningEffort)) return modelStatus(catalog, live, 'live')
  return selection == null
    ? { model: null, modelUnavailable: recorded === null ? 'catalog-unavailable' : 'selection-unavailable' }
    : modelStatus(catalog, selection.value, selection.source)
}

function toolStatus(ctx: Context, sessionId: SessionId | null, agent: Agent | undefined): ToolsSection {
  const tools = ctx.get('tools')
  if (sessionId !== null && agent === undefined) return { tools: null, toolsUnavailable: 'session-inactive' }
  if (tools === undefined) return { tools: null, toolsUnavailable: 'registry-unavailable' }
  try {
    const names = tools.schemas(agent).map(tool => tool.name).filter(name => displayId(name) !== null).sort()
    const visible = new Set(names)
    const hidden = agent === undefined ? [] : tools.schemas().map(tool => tool.name)
      .filter(name => !visible.has(name) && displayId(name) !== null).sort()
    const source: ConfigurationToolsStatus['source'] = agent === undefined ? 'global' : 'session'
    return { tools: { source, names, hidden } }
  } catch (error) {
    // A missing presentation transport can make registry enumeration fail. Its raw error may contain configuration.
    return { tools: null, toolsUnavailable: 'registry-unavailable' }
  }
}

function pluginRow(row: ConfigurationPluginRow): ConfigurationPluginRow {
  return { moduleName: displayId(row.moduleName), entryId: displayId(row.entryId), enabled: row.enabled, fiberPhase: row.fiberPhase }
}

function pluginStatus(inventory: PluginInventorySnapshot, deployment: boolean, recordedId: string | null | undefined,
  mounted: ReturnType<AgentPresetRegistry['inspectCompositions']>[number] | undefined): ConfigurationPluginsStatus {
  const global = inventory.entries.map(pluginRow)
  const presetId = mounted?.id ?? recordedId
  const activeModules = mounted === undefined ? {} : {
    activeModules: [...new Set(mounted.modules.map(item => displayId(item.moduleName)).filter(id => id !== null))],
  }
  const preset = deployment ? inventory.agentPresets?.find(item => item.isDefault)
    : inventory.agentPresets?.find(item => item.id === presetId)
  if (preset === undefined) {
    if (presetId == null) {
      const unavailable = !deployment && recordedId === undefined && inventory.agentPresets !== undefined
      return unavailable ? { global, presetUnavailable: true } : { global }
    }
    return { global, preset: { id: displayId(presetId), source: 'session', state: 'missing', rows: [], ...activeModules } }
  }
  return { global, preset: {
    id: displayId(preset.id), source: deployment ? 'default' : 'session',
    state: preset.broken === undefined ? 'configured' : 'broken', rows: preset.rows.map(pluginRow), ...activeModules,
  } }
}

/**
 * Read a point-in-time configuration and isolate failures to the affected section.
 * @param ctx - Host inventory context with optional Session, model and tool services.
 * @param sessionId - selected Session, or null for deployment configuration.
 * @param signal - cancellation of the Session projection read.
 * @param inventory - current Loader and preset inventory reader.
 * @returns allowlisted identifiers, source labels and enumerated availability reasons.
 */
export async function configurationStatus(
  ctx: Context, sessionId: SessionId | null, signal: AbortSignal, inventory: () => Promise<PluginInventorySnapshot>,
): Promise<EffectiveConfigurationStatus> {
  const sessions = ctx.get('sessionController')
  const [catalogRead, projectionRead, inventoryRead] = await Promise.allSettled([
    sessions?.modelCatalog(),
    sessions === undefined || sessionId === null ? undefined : sessions.projections({ sessionId }, signal),
    inventory(),
  ])
  signal.throwIfAborted()
  const catalog = catalogRead.status === 'fulfilled' ? catalogRead.value : undefined
  const projection = projectionRead.status === 'fulfilled' && projectionRead.value?.kind === 'sequenced'
    ? projectionRead.value.values : undefined
  const agent = sessionId === null ? undefined : ctx.get('agents')?.get(sessionId)
  let model: ModelSection
  try {
    model = selectedModel(ctx, sessionId, agent, catalog, projection?.modelSelection)
  } catch (error) {
    // The live selection reader belongs to the Agent. Its diagnostics can include provider configuration.
    model = { model: null, modelUnavailable: 'selection-unavailable' }
  }
  let plugins: ConfigurationPluginsStatus | null = null
  if (inventoryRead.status === 'fulfilled') {
    try {
      const mounted = agent === undefined ? undefined : ctx.get('agentPresets')?.inspectCompositions(agent.ctx)[0]
      plugins = pluginStatus(inventoryRead.value, sessionId === null, projection?.agentPreset, mounted)
    } catch (error) {
      // A preset inspection failure affects this section and its raw diagnostic stays on the Host.
      plugins = null
    }
  }
  return { ...model, ...toolStatus(ctx, sessionId, agent), plugins }
}
