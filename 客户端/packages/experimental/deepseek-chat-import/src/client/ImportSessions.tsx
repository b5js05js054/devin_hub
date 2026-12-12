/** Owner-only upload gesture with cancellation and durable partial-success visibility. */
import { useEffect, useRef, useState } from 'react'
import { Button, Modal, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import type { UploadAnswer, UploadProgress } from './upload.ts'
import type { ImportKey } from './locales.ts'
import css from './ImportSessions.module.css'

/** Plain callbacks; rendering never reads Host services directly. */
export interface ImportSessionsProps {
  readonly t: Translate<ImportKey>
  readonly allowed: boolean
  readonly workspaces: readonly { readonly id: string; readonly title: string }[]
  readonly limits: () => Promise<number>
  readonly upload: (
    file: File, workspaceId: string, progress: (value: UploadProgress) => void, signal: AbortSignal,
  ) => Promise<UploadAnswer>
  readonly refresh: () => Promise<void>
}
/**
 * Render an explicit import action and dialog; closing aborts the request but never deletes saved Sessions.
 * @param props - Permission, choices, localized copy and upload callbacks.
 * @returns No action without permission, otherwise one button and its dialog.
 */
export function ImportSessions({ t, allowed, workspaces, limits, upload, refresh }: ImportSessionsProps) {
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.id ?? '')
  const [file, setFile] = useState<File>()
  const [progress, setProgress] = useState<UploadProgress>()
  const [failure, setFailure] = useState<'failed' | 'tooLarge'>()
  const [count, setCount] = useState<number>()
  const operation = useRef<AbortController>()
  useEffect(() => () => { operation.current?.abort() }, [])
  useEffect(() => { if (!allowed) { operation.current?.abort(); setOpen(false) } }, [allowed])
  const close = (): void => { operation.current?.abort(); setOpen(false) }
  if (!allowed) return null
  const run = async (): Promise<void> => {
    if (file === undefined || operation.current !== undefined || !workspaces.some(item => item.id === workspaceId)) return
    const controller = new AbortController(); operation.current = controller
    setFailure(undefined); setCount(undefined); setProgress({ phase: 'reading' })
    try {
      const maximum = await limits()
      controller.signal.throwIfAborted()
      if (file.size > maximum) { setFailure('tooLarge'); return }
      const answer = await upload(file, workspaceId, setProgress, controller.signal)
      if (answer.ok) setCount(answer.value.sessionIds.length); else setFailure('failed')
    } catch (_error: unknown) { if (!controller.signal.aborted) setFailure('failed') }
    finally {
      // Written Sessions must appear even if the upload was cancelled or its outcome was lost.
      try { await refresh() } catch (_error: unknown) { if (!controller.signal.aborted) setFailure('failed') }
      if (operation.current === controller) operation.current = undefined
      setProgress(undefined)
    }
  }
  return <>
    <Button aria-label={t('action')} onClick={() => { setOpen(true) }}>{t('action')}</Button>
    <Modal open={open} onClose={close} title={t('title')} closeLabel={t('close')}>
      <div className={css.form}>
        <p>{t('privacy')}</p>
        <label>{t('file')}<input type="file" accept=".zip,application/zip" disabled={progress !== undefined}
          onChange={(event) => { setFile(event.target.files?.[0]); setFailure(undefined) }} /></label>
        <Menu open={menu} onClose={() => { setMenu(false) }} items={workspaces.map(item => ({ id: item.id, label: item.title }))}
          onSelect={(id) => { setWorkspaceId(id); setMenu(false) }}
          anchor={<Button disabled={progress !== undefined} aria-label={t('workspace')} onClick={() => { setMenu(true) }}>{workspaces.find(item => item.id === workspaceId)?.title ?? t('workspace')}</Button>} />
        {failure !== undefined && <p role="alert">{t(failure)}</p>}
        {count !== undefined && <p role="status">{t('done')}: <strong>{count}</strong></p>}
        {progress !== undefined && <p role="status">{progress.phase === 'importing' ? t('progress', { done: progress.done, total: progress.total }) : t('pending')}</p>}
        <Button variant="primary" disabled={file === undefined || progress !== undefined || !workspaces.some(item => item.id === workspaceId)} onClick={() => { void run() }}>{t(progress === undefined ? 'submit' : 'pending')}</Button>
      </div>
    </Modal>
  </>
}
