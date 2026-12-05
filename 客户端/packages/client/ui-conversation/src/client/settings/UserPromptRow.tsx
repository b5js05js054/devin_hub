/** General Settings editor for the user prompt sent with chat messages. */
import { useId, useState } from 'react'
import type { ObservableSnapshot, PropsStore } from '@deepseek-ai/dsh-client-store'
import { Button, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigFormSnapshot, SettingsMirrorSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConversationSettings } from '../../submission-settings.ts'
import type { ConversationKey } from '../locales.ts'
import type { createUserPromptSaveStore } from './user-prompt-save.ts'
import type { createPromptFileActions, PromptFileSelection, PromptPreview } from './prompt-files.ts'
import row from './EnterBehaviorRow.module.css'
import css from './UserPromptRow.module.css'

/** Accepted Host settings and the explicit actions available to this row. */
export interface UserPromptRowInjected {
  hooks: {
    promptSettings: ObservableSnapshot<ConfigFormSnapshot<ConversationSettings>>
    settingsRead: ObservableSnapshot<SettingsMirrorSnapshot>
    fileProfile: ObservableSnapshot<number | undefined>
  }
  saveUserPrompt(text: string): Promise<boolean>
  applyPreview(preview: PromptPreview): Promise<boolean>
  pickPromptFile: ReturnType<typeof createPromptFileActions>['pick']
  retryRead(): Promise<void>
}

type Review = PromptPreview | { kind: 'picking' } | { kind: 'error'; message: ConversationKey }

const fileErrors = {
  'invalid-file': 'settings.prompt.invalidFile',
  'too-large': 'settings.prompt.tooLarge',
  unavailable: 'settings.prompt.pickFailed',
} as const satisfies Record<Extract<PromptFileSelection, { kind: 'error' }>['code'], ConversationKey>

type SaveFeedback = PropsStore<ReturnType<typeof createUserPromptSaveStore>> & PropsLocale<'conversation'>
type RowProps = PropsRuntime<'settings.general.item'> & InjectFace<UserPromptRowInjected> & SaveFeedback

/**
 * Stage text locally until Save. A pristine editor follows the current Host value.
 * @param props - Host settings, save feedback and translated row copy.
 * @returns the labelled multiline editor and its save action.
 */
export function UserPromptRow({
  usePromptSettings, useSettingsRead, useFileProfile, saveUserPrompt, pickPromptFile, applyPreview, retryRead, useStore, actions, t,
}: RowProps) {
  const id = useId()
  const { status, value, writable, revision } = usePromptSettings(state => state)
  const readError = useSettingsRead(state => state.error !== null)
  const generation = useFileProfile(state => state)
  const saving = useStore(state => state.phase === 'saving')
  const [draft, setDraft] = useState<string>()
  const [review, setReview] = useState<Review>()
  const picking = review?.kind === 'picking'
  const saved = value?.userPrompt ?? ''
  const backup = value?.userPromptBackup
  const disabled = status !== 'ready' || !writable
  const dirty = draft !== undefined && draft !== saved
  const fileDisabled = disabled || saving || picking || dirty || generation === undefined || revision === undefined || readError
  const staged = review?.kind === 'import' || review?.kind === 'restore' ? review : undefined
  const stale = staged !== undefined && (staged.generation !== generation || staged.revision !== revision || disabled || readError)
  const preview = stale ? undefined : staged
  let notice: ConversationKey | undefined
  if (status === 'loading') notice = readError ? 'settings.prompt.readFailed' : 'settings.prompt.loading'
  else if (status === 'unavailable') notice = 'settings.prompt.unavailable'
  else if (!writable) notice = 'settings.prompt.readOnly'
  else if (pickPromptFile && readError) notice = 'settings.prompt.reconnect'
  else if (pickPromptFile && generation === undefined) notice = 'settings.prompt.loading'
  else if (stale) notice = 'settings.prompt.changed'
  else if (picking) notice = 'settings.prompt.picking'
  else if (dirty && pickPromptFile) notice = 'settings.prompt.unsaved'
  else if (review?.kind === 'error') notice = review.message

  async function chooseFile(): Promise<void> {
    if (!pickPromptFile || fileDisabled) return
    setReview({ kind: 'picking' })
    const selection = await pickPromptFile({ revision, generation })
    switch (selection.kind) {
      case 'selected':
        setReview({ kind: 'import', revision, generation, name: selection.name, text: selection.text })
        break
      case 'changed':
        setReview({ kind: 'error', message: 'settings.prompt.changed' })
        break
      case 'error':
        setReview({ kind: 'error', message: fileErrors[selection.code] })
        break
      case 'cancelled':
        setReview(undefined)
        break
    }
  }

  async function save(write: () => Promise<boolean>): Promise<void> {
    actions.setPhase('saving')
    const accepted = await write().catch(() => false)
    if (accepted) {
      setDraft(undefined)
      setReview(undefined)
    }
    actions.setPhase(accepted ? 'saved' : 'failed')
  }

  return (
    <div className={row.row}>
      <div className={css.content}>
        <label htmlFor={id} className={row.title}>{t('settings.prompt.title')}</label>
        <div id={`${id}-hint`} className={row.desc}>{t('settings.prompt.description')}</div>
        <textarea
          id={id}
          aria-describedby={`${id}-hint`}
          className={css.input}
          rows={3}
          value={draft ?? saved}
          disabled={disabled}
          readOnly={saving || picking || !!preview}
          onChange={(event) => { setDraft(event.target.value === saved ? undefined : event.target.value) }}
        />
        {preview && (
          <section className={css.review} aria-labelledby={`${id}-preview`}>
            <div className={row.title} id={`${id}-preview`}>
              {preview.kind === 'import'
                ? <>{t('settings.prompt.preview')} · <bdi>{preview.name}</bdi></>
                : t('settings.prompt.restore')}
            </div>
            <pre className={css.preview} tabIndex={0}>{preview.text || t('settings.prompt.empty')}</pre>
            <div className={css.actions}>
              <Button size="sm" variant="outline" autoFocus disabled={saving} onClick={() => { setReview(undefined) }}>
                {t('settings.prompt.cancel')}
              </Button>
              <Button size="sm" variant="primary" disabled={disabled || saving}
                onClick={() => { void save(() => applyPreview(preview)) }}>
                {t(preview.kind === 'import' ? 'settings.prompt.applyImport' : 'settings.prompt.confirmRestore')}
              </Button>
            </div>
          </section>
        )}
        <div className={css.actions}>
          <span className={row.desc} role="status">{notice && t(notice)}</span>
          {notice === 'settings.prompt.readFailed' && (
            <Button size="sm" variant="outline" onClick={() => { void retryRead() }}>{t('settings.prompt.retry')}</Button>
          )}
          {pickPromptFile && !preview && (
            <Button size="sm" variant="outline" disabled={fileDisabled} onClick={() => { void chooseFile() }}>
              {t('settings.prompt.import')}
            </Button>
          )}
          {pickPromptFile && !preview && backup && revision !== undefined && generation !== undefined && (
            <Button size="sm" variant="outline" disabled={fileDisabled}
              onClick={() => { setReview({ kind: 'restore', text: backup.text, revision, generation }) }}>
              {t('settings.prompt.restore')}
            </Button>
          )}
          <Button
            size="sm" variant="primary"
            disabled={disabled || saving || !dirty}
            onClick={() => { if (draft !== undefined) void save(() => saveUserPrompt(draft)) }}
          >
            {t(saving ? 'settings.prompt.saving' : 'settings.prompt.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * Announce the write result even when the user has closed Settings.
 * @param props - shared mutation feedback and localized copy.
 * @returns the shell toast while a save result is visible.
 */
export function UserPromptToast({ useStore, actions, t }: PropsRuntime<'shell.overlay'> & SaveFeedback) {
  const phase = useStore(state => state.phase)
  if (phase !== 'saved' && phase !== 'failed') return null
  return <Toast key={phase} text={t(phase === 'saved' ? 'settings.prompt.saved' : 'settings.prompt.saveFailed')}
    {...phase === 'saved' ? { tone: 'success' as const } : {}} onDone={() => { actions.setPhase('idle') }} />
}
