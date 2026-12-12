/** Shared durable and Remote types for independent side conversations. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Source Session; the Host chooses the latest stored cut. */
export interface SidechatForkRequest { readonly sessionId: SessionId }
/** Published independent conversation identity. */
export interface SidechatForkValue { readonly sessionId: SessionId }
/** A source-owned record never transfers its list to a fork. */
export interface SidechatForkedRecord { readonly sourceId: SessionId; readonly childId: SessionId; readonly childCreatedAt: number }
/** Host fold state and the list published to clients. */
export interface SideConversationsState { readonly self: SessionId; readonly ids: readonly SessionId[] }

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** An independent side conversation created from this source. */
    'plugin:client-ui-sidechat/forked': SidechatForkedRecord
  }
}
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { sideConversations: SideConversationsState }
  interface SessionProjectionMap { sideConversations: readonly SessionId[] }
}
