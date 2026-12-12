/** Read-only transcript presentation; unknown wire records remain hidden and no remote content is executed. */
import { useMemo } from 'react'
import { IconShareOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './resource.ts'
import css from './LiveShare.module.css'

type Props = PropsRuntime<'main'> & PropsLocale<'liveshare'> & InjectFace<{ address: string }>
interface MessageRow { readonly seq: number; readonly role: 'user' | 'assistant'; readonly text: string }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rows(records: readonly unknown[]): MessageRow[] {
  return records.flatMap((item) => {
    if (!record(item) || item.type !== 'event' || !record(item.event)) return []
    const event = item.event
    if (typeof event.seq !== 'number' || !record(event.data)) return []
    const role = event.type === 'user/message' ? 'user' : event.type === 'assistant/message' ? 'assistant' : undefined
    if (role === undefined) return []
    const message = role === 'user' ? event.data : event.data.message
    if (!record(message) || !Array.isArray(message.content)) return []
    const text = message.content.flatMap((part: unknown) => record(part) && part.type === 'text' && typeof part.text === 'string'
      ? [part.text] : []).join('')
    return text.length === 0 ? [] : [{ seq: event.seq, role, text }]
  })
}

/** @param props - credential-free resource address and framework hooks. @returns the reader's transcript or closed state. */
export function ViewerPanel({ address, useResource, t }: Props) {
  const resource = useResource<'liveshare'>(address)
  const value = resource.value
  const messages = useMemo(() => value?.phase === 'live' ? rows(value.records) : [], [value])
  const opening = resource.status === 'loading' || value?.phase === 'opening'
  const live = resource.status === 'live' && value?.phase === 'live'
  return <section className={css.viewer} aria-label={t('viewer.title')}>
    <div className={css.transcript}>
      <h1 className={css.title}>{t('viewer.title')}</h1>
      <p className={css.note}>{t('viewer.readOnly')}</p>
      {opening ? <div className={css.loading} role="status" aria-label={t('viewer.loading')}><StateDot state="ongoing" /></div>
        : !live ? <p role="alert">{t('viewer.closed')}</p>
          : messages.length === 0 ? <p role="status">{t('viewer.empty')}</p>
            : <ol className={css.messages} aria-label={t('viewer.messages')}>
              {messages.map(message => <li key={message.seq} className={css.message}>
                <h2 className={css.role}>{t(`viewer.${message.role}`)}</h2>
                <p className={css.text}>{message.text}</p>
              </li>)}
            </ol>}
    </div>
  </section>
}

/** @param props - sidebar-owned icon size. @returns an existing non-interactive share glyph. */
export function ViewerIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconShareOutlineRegular size={size} />
}
