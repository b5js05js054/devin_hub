/** User-initiated evidence for one visible Browser tab; no Agent control or evidence sharing. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DebugFeature, DebugGrant, LocalDebugCard, LocalDebugReply, LocalDebugRequest } from '@deepseek-ai/dsh-browser-use'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BrowserBodyProps } from './BrowserBody.tsx'
import css from './Browser.module.css'

const features: readonly DebugFeature[] = ['console', 'network', 'errors', 'screenshot', 'performance', 'sourceMap', 'breakpoints', 'pause']
const mapKeys = { inline: 'debug.inline', external: 'debug.remoteMap', none: 'debug.none', unsupported: 'debug.invalidMap' } as const
interface DebugProps extends Pick<BrowserBodyProps, 't' | 'debug'> {
  tabId: ReturnType<BrowserBodyProps['useTabInfo']>['tab']['id']
  url: string | undefined
  supported: boolean
}

/** @param props - selected tab, scoped commands and localized copy. @returns its volatile evidence panel. */
export function LocalDebugPanel({ t, debug, tabId, url, supported }: DebugProps): ReactNode {
  const [card, setCard] = useState<LocalDebugCard | null>(null)
  const [reason, setReason] = useState<Extract<LocalDebugReply, { ok: false }>['reason']>()
  const [busy, setBusy] = useState(false)
  const [scriptId, setScript] = useState(0)
  const [line, setLine] = useState('1')
  const owner = useRef<{ open: boolean; grant?: DebugGrant }>({ open: true })
  useEffect(() => {
    const entry: typeof owner.current = { open: true }
    owner.current = entry
    return () => {
      entry.open = false
      if (entry.grant) void debug(tabId, { action: 'detach', grant: entry.grant })
    }
  }, [debug, tabId])
  const run = async (request: LocalDebugRequest): Promise<void> => {
    const entry = owner.current
    setBusy(true)
    try {
      const result = await debug(tabId, request)
      if (!entry.open) {
        if (request.action === 'attach' && result.ok && result.card) void debug(tabId, { action: 'detach', grant: result.card.grant })
        return
      }
      if (result.ok) {
        if (result.card) entry.grant = result.card.grant
        else delete entry.grant
        setCard(result.card)
        setReason(undefined)
      } else {
        setReason(result.reason)
        if (result.reason === 'expired') { delete entry.grant; setCard(null) }
      }
    } catch { if (entry.open) setReason('unknown') }
    finally { if (entry.open) setBusy(false) }
  }
  const selected = card?.scripts.find(item => item.id === scriptId) ?? card?.scripts[0]
  const origin = url ? URL.parse(url) : null
  const local = origin && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  const position = card?.paused
  const action = (kind: 'read' | 'detach' | 'screenshot' | 'performance' | 'removeBreakpoint' | 'pause' | 'resume'): void => {
    if (card) void run({ action: kind, grant: card.grant })
  }
  return <section className={css.debug} aria-label={t('debug.title')}>
    <header><strong>{t('debug.title')}</strong><span>{card?.origin ?? t(supported ? 'debug.protocol' : 'debug.iframe')}</span></header>
    <p>{t('agent.debugOnly')}</p>
    <dl className={css.features}>{features.map(feature => <div key={feature}>
      <dt>{t(`debug.${feature}`)}</dt>
      <dd>{t(card ? card.capabilities[feature] ? 'debug.available' : 'debug.unsupported' : supported ? 'debug.probe' : 'debug.unsupported')}</dd>
    </div>)}</dl>
    {supported && !card && <><p>{t(local ? 'debug.note' : 'debug.unconfirmed')}</p>
      <Button variant="outline" size="sm" disabled={!local || busy} onClick={() => { if (url) void run({ action: 'attach', expectedUrl: url, ownProject: true }) }}>{t('debug.attach')}</Button></>}
    {card && <>
      <p>{t('debug.safety')}</p>
      <div className={css.controls}>
        <Button size="sm" disabled={busy} onClick={() => { action('read') }}>{t('debug.read')}</Button>
        <Button size="sm" disabled={busy || !card.capabilities.screenshot} onClick={() => { action('screenshot') }}>{t('debug.capture')}</Button>
        <Button size="sm" disabled={busy || !card.capabilities.performance} onClick={() => { action('performance') }}>{t('debug.sample')}</Button>
        <Button size="sm" disabled={busy || !card.capabilities.pause} onClick={() => { action(position ? 'resume' : 'pause') }}>{t(position ? 'debug.resume' : 'debug.stop')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { action('detach') }}>{t('debug.detach')}</Button>
      </div>
      {card.capabilities.breakpoints && selected && <div className={css.controls}>
        <label>{t('debug.script')}<select value={selected.id} onChange={e => { setScript(Number(e.target.value)) }}>
          {card.scripts.map(item => <option value={item.id} key={item.id}>{t('debug.source', { id: String(item.id), lines: String(item.lines) })} · {t(mapKeys[item.map])}</option>)}
        </select></label>
        <label>{t('debug.line')}<input type="number" min={1} max={selected.lines} value={line} onChange={e => { setLine(e.target.value) }} /></label>
        {card.breakpoint ? <Button size="sm" disabled={busy} onClick={() => { action('removeBreakpoint') }}>{t('debug.remove')}</Button>
          : <Button size="sm" disabled={busy || !Number.isSafeInteger(Number(line)) || Number(line) < 1 || Number(line) > selected.lines}
            onClick={() => { void run({ action: 'breakpoint', grant: card.grant, script: selected.id, line: Number(line) }) }}>{t('debug.set')}</Button>}
      </div>}
      {card.breakpoint && <p>{t('debug.breakAt', { script: String(card.breakpoint.script), line: String(card.breakpoint.line) })}</p>}
      <p role="status">{position ? t('debug.paused', { script: String(position.script), line: String(position.line), column: String(position.column) }) : t('debug.running')}
        {position?.original && <> · {t('debug.original', { source: String(position.original.source), line: String(position.original.line), column: String(position.original.column) })}</>}</p>
      {card.metrics && <dl className={css.features}>{Object.entries(card.metrics).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
      {card.events.length === 0 ? <p>{t('debug.empty')}</p> : <ol>{card.events.map(event => <li key={event.seq} value={event.seq}>
        {event.kind === 'console' ? <>{t('debug.console')} · {event.level} · {t('debug.args', { count: String(event.arguments) })}</>
          : event.kind === 'error' ? <>{t('debug.errors')} · {event.category} · {t('debug.errLine', { line: String(event.line) })}</>
          : <>{t('debug.network')} · {event.resource} · {event.status} · {t(event.site === 'local' ? 'debug.local' : 'debug.external')}</>}
      </li>)}</ol>}
      {card.screenshot && <figure><img src={card.screenshot.dataUrl} alt={t('debug.screenshot')} /><figcaption>{t('debug.history')} · {card.screenshot.afterEvent
        ? t('debug.afterEvent', { seq: String(card.screenshot.afterEvent) }) : t('debug.beforeEvents')}</figcaption></figure>}
    </>}
    {reason && <p role="alert">{t(`debug.${reason}`)}</p>}
  </section>
}
