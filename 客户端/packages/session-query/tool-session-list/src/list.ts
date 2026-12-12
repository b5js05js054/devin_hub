/** Header-only metadata selection for optional discovery tools. */
import type { Context } from '@deepseek-ai/cordis'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-session-query'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

/** Optional model-authored pagination arguments. */
export interface PageInput { readonly limit?: number; readonly offset?: number }
/** Optional ordinary-Session selection arguments. */
export interface SessionListInput extends PageInput { readonly workspace_id?: string; readonly archived?: boolean }
interface SessionListItem { session_id: SessionId; title: string | null; created_at: string; updated_at: string }
/** Entries returned when the caller omits limit; part of the model-visible protocol. */
export const DEFAULT_PAGE_LIMIT = 20
/** Largest accepted page; part of the model-visible protocol. */
export const MAX_PAGE_LIMIT = 100

/**
 * Validate model pagination before reading registry or persistence state.
 * @param input - optional model arguments.
 * @returns the resolved page size and starting offset.
 */
export function resolvePage(input: PageInput): { limit: number; offset: number } {
  const limit = input.limit ?? DEFAULT_PAGE_LIMIT
  const offset = input.offset ?? 0
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ToolArgsError([`limit must be an integer from 1 to ${String(MAX_PAGE_LIMIT)}`])
  }
  if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolArgsError(['offset must be a non-negative safe integer'])
  return { limit, offset }
}

/**
 * Read Workspaces in registry order, including empty records.
 * @param ctx - context with the Workspace registry.
 * @param input - model pagination.
 * @param signal - caller cancellation.
 * @returns Workspace metadata with ISO timestamps.
 */
export function listWorkspaces(ctx: Context, input: PageInput, signal: AbortSignal) {
  const { limit, offset } = resolvePage(input)
  signal.throwIfAborted()
  return ctx.workspaceRegistry.list().slice(offset, offset + limit).map(workspace => ({
    workspace_id: workspace.id, title: workspace.title, path: workspace.path,
    created_at: workspace.createdAt, updated_at: workspace.updatedAt,
  }))
}

/**
 * Select ordinary Session headers without opening event logs or activating Agents.
 * @param ctx - header and Workspace providers.
 * @param input - selection and pagination.
 * @param signal - caller cancellation.
 * @returns matching lightweight metadata ordered by activity then identity.
 */
export async function listSessions(ctx: Context, input: SessionListInput, signal: AbortSignal): Promise<SessionListItem[]> {
  const { limit, offset } = resolvePage(input)
  signal.throwIfAborted()
  const workspace = input.workspace_id === undefined ? undefined : ctx.workspaceRegistry.get(WorkspaceId(input.workspace_id))
  if (input.workspace_id !== undefined && workspace === undefined) {
    throw new ToolArgsError([`workspace_id ${JSON.stringify(input.workspace_id)} is not registered; use list_workspace to find a workspace`])
  }
  const headers = workspace === undefined
    ? (await ctx.sessionQuery.listSessions(signal)).map(record => record.header)
    : workspace.getSessionHeaders()
  signal.throwIfAborted()
  const archived = new Set(ctx.workspaceRegistry.archivedSessionIds)
  const items = headers.filter(header => header.origin !== 'subagent' && archived.has(header.id) === (input.archived ?? false))
    .map((header) => {
      const metadata = readMetadata(ctx, header)
      return { session_id: header.id, title: metadata.title, created_at: new Date(header.createdAt).toISOString(),
        updatedAt: Math.max(header.createdAt, metadata.lastPromptAt ?? 0) }
    })
  items.sort((a, b) => b.updatedAt - a.updatedAt || (a.session_id < b.session_id ? -1 : 1))
  return items.slice(offset, offset + limit)
    .map(({ updatedAt, ...item }) => ({ ...item, updated_at: new Date(updatedAt).toISOString() }))
}

/** Cold cache misses remain explicit rather than triggering an event-log read. */
function readMetadata(ctx: Context, header: SessionHeader): { title: string | null; lastPromptAt: number | null } {
  const live = ctx.sessions.get(header.id)
  const cache = ctx.get('sessionProjectionCache')
  const snapshot = live === undefined
    ? cache?.cachedSnapshot(header, ['title', 'sessionListMetadata']) ?? cache?.cachedPredecessorTitle(header)
    : ctx.sessionProjections.snapshot(live, ['title', 'sessionListMetadata'])
  return { title: snapshot?.values.title ?? null, lastPromptAt: snapshot?.values.sessionListMetadata?.lastPromptAt ?? null }
}
