/** Exact Session selection and point-in-time Host capability outcomes. */
import { useId, useState, type ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Button, Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PluginManagerPageProps } from './PluginManagerPage.tsx'
import type { PluginManagerLocaleKey } from './locales.ts'
import css from './SessionCapabilities.module.css'

type Props = Pick<PluginManagerPageProps, 'useSessions' | 'useResource' | 't'>
const DEPENDENCY_KEYS = {
  available: 'capabilitiesPtcAvailable', missing: 'capabilitiesPtcMissing',
  'unsupported-language': 'capabilitiesPtcUnsupported', 'not-required': 'capabilitiesPtcNotRequired',
} satisfies Record<string, PluginManagerLocaleKey>

function CapabilityRead({ sessionId, revision, useResource, t }: Pick<Props, 'useResource' | 't'> & { sessionId: SessionId; revision: number }): ReactNode {
  const resource = useResource<'session-capabilities'>(`dsh-resource://session-capabilities/${encodeURIComponent(sessionId)}?read=${revision}`)
  if (resource.status === 'loading') return <p role="status">{t('loading')}</p>
  if (resource.status === 'none') return <p role="alert">{t('capabilitiesNoProvider')}</p>
  if (resource.status !== 'live' || resource.value === undefined || resource.value.sessionId !== sessionId) {
    return <p role="alert">{t('capabilitiesUnavailable')}</p>
  }
  const value = resource.value
  const groups = [
    ['capabilitiesDirect', value.direct], ['capabilitiesNested', value.nested],
    ['capabilitiesDeferred', value.discoverable], ['capabilitiesRestricted', value.restricted],
    ['capabilitiesAdmitted', value.visible],
  ] as const
  return <>
    <dl className={css.facts}>
      <div><dt>{t('capabilitiesPreset')}</dt><dd>{value.preset.status === 'selected' ? value.preset.id : t(value.preset.status === 'none' ? 'capabilitiesPresetNone' : 'capabilitiesPresetUnavailable')}</dd></div>
      <div><dt>{t('capabilitiesMode')}</dt><dd>{t(value.mode === 'native' ? 'capabilitiesNative' : 'capabilitiesPtc')}</dd></div>
      <div><dt>{t('capabilitiesDependency')}</dt><dd>{t(DEPENDENCY_KEYS[value.runtimeDependencies.ptcRuntime])}</dd></div>
    </dl>
    <div className={css.groups}>{groups.map(([label, names]) => <section key={label} aria-label={t(label)}>
      <h3>{t(label)}</h3>
      {names.length === 0 ? <p>{t('capabilitiesNoTools')}</p> : <ul>{names.map(name => <li key={name}><code>{name}</code></li>)}</ul>}
    </section>)}</div>
  </>
}

/**
 * Inspect a selected Session without borrowing the main panel's Session identity.
 * @param props - framework Session and resource readers with localized copy.
 * @returns the capability inspection section.
 */
export function SessionCapabilities({ useSessions, useResource, t }: Props): ReactNode {
  const ids = useSessions(state => state.ids)
  const byId = useSessions(state => state.byId)
  const [selected, setSelected] = useState<SessionId>()
  const [revision, setRevision] = useState(0)
  const [open, setOpen] = useState(false)
  const heading = useId()
  const sessionId = selected !== undefined && byId[selected] !== undefined ? selected : undefined
  const label = (id: SessionId): string => `${byId[id]?.displayTitle ?? id} · ${id}`
  return <section className={css.panel} aria-labelledby={heading}>
    <header><h2 id={heading}>{t('capabilitiesTitle')}</h2>
      <Menu open={open} onClose={() => setOpen(false)} portal autoFocus anchor={
        <Button size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>{sessionId === undefined ? t('capabilitiesChoose') : label(sessionId)}</Button>
      }>{ids.map(id => <MenuItemButton key={id} onSelect={() => { setSelected(id); setRevision(0); setOpen(false) }}>{label(id)}</MenuItemButton>)}</Menu>
      {sessionId === undefined ? null : <Button size="sm" onClick={() => setRevision(value => value + 1)}>{t('capabilitiesRecheck')}</Button>}
    </header>
    {sessionId === undefined ? <p>{t('capabilitiesPrompt')}</p> : <CapabilityRead key={`${sessionId}:${revision}`} sessionId={sessionId} revision={revision} useResource={useResource} t={t} />}
    <p className={css.hint}>{t('capabilitiesHint')}</p>
  </section>
}
