/** The dialogs one stored bot opens from its row: Edit, Check setup, Replace secret and Remove. */
import clsx from 'clsx'
import { useCallback, useState } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImBotAccessView, ImBotId, ImBotUpdateRequest, ImBotView } from '../types.ts'
import type { BotsActions } from './actions.ts'
import { accessKind, type AccessKind, type Translate } from './copy.ts'
import { ChoiceCards, DialogActions, TextField, type ChoiceCard } from './DialogParts.tsx'
import { DispatchFields, dispatchDraft, dispatchOf, dispatchProblem, type DispatchDraft, type WorkspaceChoice } from './DispatchFields.tsx'
import { Readiness, type ReadinessCheck } from './Readiness.tsx'
import css from './Dialog.module.css'

/**
 * The access a choice saves. Agents may always publish into the admitted chats, since the bot's own agent answers
 * through that right; a kept list keeps its users and chats.
 */
function accessOf(bot: ImBotView, kind: AccessKind): Pick<ImBotAccessView, 'users' | 'chats' | 'writable'> {
  switch (kind) {
    /* v8 ignore next -- the Only me choice is offered only for a bot with an owner */
    case 'owner': return { users: bot.owner === undefined ? [] : [bot.owner], chats: [], writable: true }
    case 'anyone': return { users: [], chats: [], writable: true }
    case 'limited': return { users: bot.access.users, chats: bot.access.chats, writable: true }
  }
}

/**
 * The access choices of one bot: only its owner when it has one, everyone, and its current list when it has one
 * neither choice describes.
 */
function accessCards(bot: ImBotView, t: Translate): ChoiceCard<AccessKind>[] {
  const cards: ChoiceCard<AccessKind>[] = []
  if (bot.owner !== undefined) {
    cards.push({
      value: 'owner', title: t('accessChoiceOwner'), description: t('accessChoiceOwnerDescription'),
      mark: 'owner', avatar: bot.ownerAvatar,
    })
  }
  cards.push({
    value: 'anyone', title: t('accessChoiceAnyone'), description: t('accessChoiceAnyoneDescription'),
    mark: 'anyone',
  })
  if (accessKind(bot) === 'limited') {
    cards.push({
      value: 'limited', title: t('accessChoiceKeep'),
      description: t('accessChoiceKeepDescription', { users: String(bot.access.users.length), chats: String(bot.access.chats.length) }),
    })
  }
  return cards
}

/** Props shared by the row dialogs. */
interface RowDialogProps {
  readonly t: Translate
  readonly bot: ImBotView
  readonly onClose: () => void
}

/**
 * Edit one bot's name, who may talk to it and its answering agent; its row's switch turns it on or off. A failed save keeps the dialog
 * open; the outcome is reported as an app-wide notice either way.
 * @param props - the bot, the save callback, the choice reader, the known Workspaces and the close callback.
 * @returns the open dialog.
 */
export function EditBotDialog({ t, bot, onClose, save, loadChoices, workspaces }: RowDialogProps & {
  readonly save: (id: ImBotId, patch: ImBotUpdateRequest) => Promise<boolean>
  readonly loadChoices: BotsActions['dispatchChoices']
  readonly workspaces: readonly WorkspaceChoice[]
}) {
  const [name, setName] = useState(bot.label)
  const [access, setAccess] = useState<AccessKind>(() => accessKind(bot))
  const [dispatch, setDispatch] = useState<DispatchDraft>(() => dispatchDraft(bot.access.dispatch))
  const [attempted, setAttempted] = useState(false)
  const [saving, setSaving] = useState(false)
  const closeUnlessSaving = useCallback((): void => { if (!saving) onClose() }, [onClose, saving])
  const submit = useCallback(async (): Promise<void> => {
    setAttempted(true)
    if (dispatchProblem(dispatch) !== undefined) return
    setSaving(true)
    const saved = await save(bot.id, {
      label: name.trim(),
      access: { ...accessOf(bot, access), dispatch: dispatchOf(dispatch) },
    })
    setSaving(false)
    if (saved) onClose()
  }, [access, bot, dispatch, name, onClose, save])
  const saveEdit = useCallback((): void => { void submit() }, [submit])
  return (
    <Modal open className={clsx(css.dialog)} contentClassName={clsx(css.dialogContent)} title={t('editTitle')} closeLabel={t('close')} onClose={closeUnlessSaving}
      footer={<DialogActions actions={[
        { id: 'cancel', label: t('cancel'), disabled: saving, onClick: onClose },
        { id: 'save', label: t('save'), primary: true, disabled: name.trim() === '',
          busy: saving, busyLabel: t('waiting'), onClick: saveEdit },
      ]} />}>
      <TextField label={t('name')} value={name} onChange={setName} autofocus />
      <section className={css.section} aria-label={t('access')}>
        <h3 className={css.sectionTitle}>{t('access')}</h3>
        <ChoiceCards label={t('access')} value={access} onChange={setAccess} cards={accessCards(bot, t)} />
      </section>
      <DispatchFields t={t} draft={dispatch} onChange={setDispatch} loadChoices={loadChoices}
        workspaces={workspaces} showProblem={attempted} />
    </Modal>
  )
}

/**
 * Show whether one bot's application is set up; the page starts the check when it opens the dialog.
 * @param props - the bot, the running check, its restart and the close callback.
 * @returns the open dialog.
 */
export function CheckBotDialog({ t, bot, onClose, check, onRetry }: RowDialogProps & {
  readonly check: ReadinessCheck
  readonly onRetry: () => void
}) {
  return (
    <Modal open className={clsx(css.dialog)} contentClassName={clsx(css.dialogContent)} title={t('checkTitle', { name: bot.label })} closeLabel={t('close')} onClose={onClose}
      footer={<DialogActions actions={[
        { id: 'retry', label: t('retry'), disabled: check.kind === 'checking', onClick: onRetry },
        { id: 'done', label: t('done'), primary: true, onClick: onClose },
      ]} />}>
      <Readiness check={check} t={t} />
    </Modal>
  )
}

/**
 * Replace one bot's secret; a failed replacement keeps the dialog open.
 * @param props - the bot, the replace callback and the close callback.
 * @returns the open dialog.
 */
export function SecretDialog({ t, bot, onClose, replaceSecret }: RowDialogProps & { readonly replaceSecret: BotsActions['replaceSecret'] }) {
  const [secret, setSecret] = useState('')
  const [saving, setSaving] = useState(false)
  const closeUnlessSaving = useCallback((): void => { if (!saving) onClose() }, [onClose, saving])
  const submit = useCallback((): void => {
    setSaving(true)
    void replaceSecret(bot.id, secret).then((saved) => {
      setSaving(false)
      if (saved) onClose()
    })
  }, [bot.id, onClose, replaceSecret, secret])
  return (
    <Modal open className={clsx(css.dialog)} contentClassName={clsx(css.dialogContent)} title={t('secretTitle')} description={t('secretDescription')} closeLabel={t('close')}
      onClose={closeUnlessSaving}
      footer={<DialogActions actions={[
        { id: 'cancel', label: t('cancel'), disabled: saving, onClick: onClose },
        { id: 'save', label: t('save'), primary: true, disabled: secret === '',
          busy: saving, busyLabel: t('waiting'), onClick: submit },
      ]} />}>
      <TextField label={t('secretField')} value={secret} onChange={setSecret} secret autofocus />
    </Modal>
  )
}

/**
 * Confirm removing one bot. The removal starts when the dialog closes, and its outcome is an app-wide notice.
 * @param props - the bot, the confirm callback and the close callback.
 * @returns the open dialog.
 */
export function RemoveBotDialog({ t, bot, onClose, onConfirm }: RowDialogProps & { readonly onConfirm: () => void }) {
  const confirm = useCallback((): void => { onClose(); onConfirm() }, [onClose, onConfirm])
  return (
    <Modal open className={clsx(css.dialog)} contentClassName={clsx(css.dialogContent)} title={t('removeTitle', { name: bot.label })} description={t('removeDescription')} closeLabel={t('close')}
      onClose={onClose}
      footer={<DialogActions actions={[
        { id: 'cancel', label: t('cancel'), onClick: onClose },
        { id: 'remove', label: t('remove'), primary: true, danger: true, onClick: confirm },
      ]} />} />
  )
}
