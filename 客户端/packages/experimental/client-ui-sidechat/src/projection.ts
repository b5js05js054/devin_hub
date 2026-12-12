/** Source-owned side conversation list, restored only through Session projections. */
import { z } from 'zod'
import { SessionId, pluginRecordOf } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { SideConversationsState } from './types.ts'

const id = z.string().min(1).transform(SessionId)
const record = z.object({ sourceId: id, childId: id, childCreatedAt: z.number().int().nonnegative() }).strict()
/** Fork-inherited list records remain attributed to their original source. */
export const sideConversationsProjection: Required<ProjectionDefinition<'sideConversations'>> = {
  key: 'sideConversations', stateVersion: 1,
  stateSchema: z.object({ self: id, ids: z.array(id) }).strict(),
  init: header => ({ self: header.id, ids: [] }),
  apply: (state: SideConversationsState, event) => {
    const value = pluginRecordOf(event)
    if (value?.type !== 'plugin:client-ui-sidechat/forked') return state
    const parsed = record.safeParse(value.data)
    if (!parsed.success || parsed.data.sourceId !== state.self || state.ids.includes(parsed.data.childId)) return state
    return { ...state, ids: [...state.ids, parsed.data.childId] }
  },
  wire: { viewSchema: z.array(id), view: state => state.ids },
}
