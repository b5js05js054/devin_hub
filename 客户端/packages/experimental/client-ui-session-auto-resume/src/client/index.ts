/** Browser half: the Session recovery card and its `sessionAutoResume` Remote calls. */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-experimental-api-session-auto-resume/remote'
import { mountAutoResume } from './mount.ts'

export { inject } from './mount.ts'
export type { RecoveryCardProps, SessionAutoResumeInjected } from './RecoveryCard.tsx'
export type { SessionAutoResumeKey } from './locales.ts'

/**
 * Mount the recovery card and its Remote methods.
 * @param ctx - browser plugin context.
 * @returns disposer joining UI and Remote withdrawal.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountAutoResume(ctx, remote)
}
