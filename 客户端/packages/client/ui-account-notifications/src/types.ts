/** Account notification presentation uses the authenticated account service DTOs. */
import type { Volatile } from '@deepseek-ai/cordis'
import type { AccountNotification } from '@deepseek-ai/dsh-deepseek-account/types'

/** Polling delay used until a successful server batch supplies its own delay. */
export interface AccountNotificationsConfig { readonly notificationPollIntervalMs: Volatile<number> }
/** Notification controller snapshot shared by data and presentation. */
export interface NotificationState {
  readonly status: 'unavailable' | 'loading' | 'ready' | 'failed'
  readonly notices: readonly AccountNotification[]
}
/** Account launcher visibility and its existing settings action. */
export interface NotificationOwner { readonly visible: boolean; readonly openAccount: () => void }
