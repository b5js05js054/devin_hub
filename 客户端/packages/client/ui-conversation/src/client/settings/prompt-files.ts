/** Desktop instruction file selection and revision-fenced updates to the conversation settings. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { USER_PROMPT_BACKUP_FIELD, USER_PROMPT_FIELD, type ConversationSettings } from '../../submission-settings.ts'

/** File previews returned by the optional desktop preload. */
export type PromptFileSelection =
  | { kind: 'selected'; name: string; text: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; code: 'invalid-file' | 'too-large' | 'unavailable' }

/** A reconnected Host may reuse the previous profile's namespace revision. */
interface PromptFileScope { revision: number; generation: number }

/** Prompt and profile the user reviewed before confirmation. */
export type PromptPreview = PromptFileScope & (
  | { kind: 'import'; name: string; text: string }
  | { kind: 'restore'; text: string }
)

function desktopPromptFilePicker() {
  if (typeof window === 'undefined') return undefined
  const { promptFiles } = (window as Window & {
    dshDesktop?: { promptFiles?: { pick(): Promise<PromptFileSelection> } }
  }).dshDesktop ?? {}
  return typeof promptFiles?.pick === 'function' ? () => promptFiles.pick() : undefined
}

/**
 * Bind file previews to the accepted version of the current profile. A reconnect
 * invalidates outstanding previews before the settings mirror loads the new Host.
 * @param ctx - plugin context that owns the connection listener.
 * @param form - conversation settings for this profile.
 * @returns the optional picker, profile generation and confirmed write action.
 */
export function createPromptFileActions(ctx: Context, form: ConfigForm<ConversationSettings>) {
  const picker = desktopPromptFilePicker()
  const profile = createSnapshotStore<number | undefined>(0)
  if (picker) {
    let generation = 0
    ctx.on('connection/reset', () => {
      const current = ++generation
      profile.set(undefined)
      void ctx.configForms.describe().ensure().then(() => {
        if (current === generation) profile.set(current)
      })
    })
  }

  function current(scope: PromptFileScope): boolean {
    const { status, writable, revision } = form.getSnapshot()
    return status === 'ready' && writable && revision === scope.revision
      && profile.getSnapshot() === scope.generation && ctx.configForms.describe().getSnapshot().error === null
  }

  return {
    profile,
    pick: picker && (async (scope: PromptFileScope): Promise<PromptFileSelection | { kind: 'changed' }> => {
      let selected: PromptFileSelection
      try {
        selected = await picker()
      } catch (_unavailable) {
        selected = { kind: 'error', code: 'unavailable' }
      }
      return selected.kind === 'selected' && !current(scope) ? { kind: 'changed' } : selected
    }),
    apply: (preview: PromptPreview): Promise<boolean> => {
      if (!current(preview)) return Promise.resolve(false)
      return form.mutate([
        { op: 'set', path: [USER_PROMPT_FIELD], value: preview.text },
        preview.kind === 'import'
          ? { op: 'set', path: [USER_PROMPT_BACKUP_FIELD], value: { text: form.getSnapshot().value?.userPrompt ?? '' } }
          : { op: 'unset', path: [USER_PROMPT_BACKUP_FIELD] },
      ], preview.revision)
    },
  }
}
