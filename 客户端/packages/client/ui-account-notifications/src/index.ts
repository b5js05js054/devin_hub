/** Host polling configuration; authenticated notification work belongs to the Client and account provider. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import type { AccountNotificationsConfig } from './types.ts'

/** Public polling configuration projected to the browser. */
export type Config = AccountNotificationsConfig
/** Initial polling interval; successful server batches replace it for that account lifetime. */
export const Config = schema.object({
  notificationPollIntervalMs: schema.natural().min(1).max(2_147_483_647).default(600_000).volatile(),
})
/** @param _ctx - Host owner. @param _config - validated polling configuration. */
export function apply(_ctx: Context, _config: Config): void {}
