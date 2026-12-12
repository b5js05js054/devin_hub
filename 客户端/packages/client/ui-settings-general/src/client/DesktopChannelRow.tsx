/** Desktop-only feed selection; native authorization and persistence stay in Electron. */
import { useCallback, useState } from 'react'
import { Button, Menu, Toast, IconChevronDownOutlineRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { DesktopChannelSource } from './desktop-channel-source.ts'
import type { DesktopUpdateChannel } from '../types.ts'
import css from './DesktopChannelRow.module.css'

/** Framework-bound read, explicit read retry, and selection callbacks. */
export interface DesktopChannelRowInjected {
  hooks: { channel: DesktopChannelSource['store'] }
  select(channel: DesktopUpdateChannel): Promise<void>
  refresh(): Promise<void>
}

/**
 * Render committed shell preferences without exposing locked Nightly or authorizing installation.
 * @param props - Renderer-bound preferences, explicit selection and localized copy.
 * @returns The General settings row.
 */
export function DesktopChannelRow({ useChannel, select, refresh, t }: PropsRuntime<'settings.general.item'>
  & PropsLocale<'settings'> & InjectFace<DesktopChannelRowInjected>) {
  const { status, failed, operation } = useChannel(value => value)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  const choose = useCallback((channel: string) => {
    setOpen(false)
    if (channel === 'stable' || channel === 'develop' || channel === 'nightly') void select(channel)
  }, [select])
  const ready = status?.kind === 'ready' ? status : undefined
  const busy = operation !== 'idle'
  const failure = failed ? 'read' : status?.kind === 'error' ? status.reason : undefined
  return <div className={css.row} role="group" aria-label={t('desktop.channel.title')}>
    <div className={css.text}>
      <div className={css.title}>{t('desktop.channel.title')}</div>
      <div className={css.description}>{t('desktop.channel.description')}</div>
      {failure !== undefined ? <>
        <div role="alert" className={css.description}>{t(`desktop.channel.error.${failure}`)}</div>
        <Button variant="outline" size="sm" className={css.retry} disabled={busy} aria-busy={busy}
          onClick={() => { void refresh() }}>{t('desktop.channel.retry')}</Button>
      </> : null}
    </div>
    <Menu open={open && !busy} onClose={close} portal align="end" autoFocus
      selectedId={ready?.channel ?? ''}
      items={[{ id: 'stable', label: t('desktop.channel.stable') }, { id: 'develop', label: t('desktop.channel.develop') },
        ...(ready?.unlocked === true ? [{ id: 'nightly', label: t('desktop.channel.nightly') }] : [])]}
      onSelect={choose}
      anchor={<Button className={css.selector} disabled={busy || failed || ready === undefined}
        aria-busy={busy} aria-label={t('desktop.channel.title')} aria-haspopup="menu" aria-expanded={open && !busy}
        onClick={() => { setOpen(value => !value) }}>
        {ready === undefined
          ? operation === 'loading' ? t('desktop.channel.loading') : t('desktop.channel.unavailable')
          : t(`desktop.channel.${ready.channel}`)}
        <IconChevronDownOutlineRegular />
      </Button>} />
  </div>
}

/** Result observation belongs to the shell overlay, not the dismissible Settings panel. */
export interface DesktopChannelToastInjected {
  hooks: { channel: DesktopChannelSource['store'] }
  dismiss(sequence: number): void
}

/**
 * Report the actual selection result even when Settings has closed.
 * @param props - Renderer-bound operation result and localized copy.
 * @returns The current result toast, or nothing.
 */
export function DesktopChannelToast({ useChannel, dismiss, t }: PropsRuntime<'shell.overlay'>
  & PropsLocale<'settings'> & InjectFace<DesktopChannelToastInjected>) {
  const notice = useChannel(value => value.notice)
  if (notice === undefined) return null
  return <Toast key={notice.sequence} text={t(`desktop.channel.result.${notice.outcome}`)}
    {...notice.outcome === 'applied' ? { tone: 'success' as const } : { icon: <IconWarningOutlineRegular /> }}
    onDone={() => { dismiss(notice.sequence) }} />
}
