/** Read-only configuration of the deployment or the retained main conversation. */
import { useEffect, useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ConfigurationPluginRow, EffectiveConfigurationStatus } from '@deepseek-ai/dsh-host-plugin-inventory/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './EffectiveConfiguration.module.css'

/** Settings-owned Remote read, cancelled on refresh, unmount or a change of Session. */
export interface ConfigurationStatusInjected {
  readStatus: (sessionId: SessionId | null, signal: AbortSignal) => Promise<EffectiveConfigurationStatus>
}

type Props = PropsRuntime<'settings.plugins.tab'> & PropsLocale<'settings.pluginInventory'> & InjectFace<ConfigurationStatusInjected>
type Translate = Props['t']
type Result = { status: 'loading' } | { status: 'error' } | { status: 'ready'; snapshot: EffectiveConfigurationStatus }

const phaseKeys = { pending: 'pending', loading: 'loadingPhase', active: 'active', failed: 'failed', unloading: 'unloading' } as const

function PluginRows({ rows, t }: { rows: readonly ConfigurationPluginRow[]; t: Translate }) {
  if (rows.length === 0) return <p>{t('noRows')}</p>
  return <details>
    <summary>{t('rows', { count: rows.length })}</summary>
    <ul>{rows.map((row, index) => {
      const state = row.enabled === 'conditional' ? 'conditionalTag' : row.enabled ? 'enabledTag' : 'disabledTag'
      const phase = row.fiberPhase === null ? 'unobserved' : phaseKeys[row.fiberPhase]
      return <li key={row.entryId === null ? JSON.stringify([row.moduleName, index]) : row.entryId}>
        <span>{row.moduleName ?? t('notReported')}</span>
        {row.entryId !== null && row.entryId !== row.moduleName && <small>{row.entryId}</small>}
        <small>{t('pluginState', { state: t(state), phase: t(phase) })}</small>
      </li>
    })}</ul>
  </details>
}

function StatusDetails({ snapshot, t }: { snapshot: EffectiveConfigurationStatus; t: Translate }) {
  const { model, tools, plugins } = snapshot
  const preset = plugins?.preset
  return <>
    <section><h3>{t('route')}</h3>
      {model === null ? <p>{t(snapshot.modelUnavailable ?? 'selection-unavailable')}</p> : <>
        <dl>
          <dt>{t('provider')}</dt><dd>{model.provider}<small>{t(model.source)}</small></dd>
          <dt>{t('model')}</dt><dd>{model.model}<small>{t(model.source)}</small></dd>
          <dt>{t('effort')}</dt><dd>{model.effort ?? t(model.source === 'projection' ? 'storedEffort' : 'notReported')}{model.effortSource && <small>{t(model.effortSource)}</small>}</dd>
        </dl>
        <p>{t(model.availability)}</p>{model.effortUnlisted && <p>{t('effortUnlisted')}</p>}
      </>}
    </section>
    <section><h3>{t('tools')}</h3>
      {tools === null ? <p>{t(snapshot.toolsUnavailable ?? 'registry-unavailable')}</p> : <>
        <h4>{t(tools.source === 'global' ? 'toolGlobal' : 'toolSession')}</h4>
        {tools.names.length === 0 ? <p>{t('noTools')}</p> : <ul>{tools.names.map(name => <li key={name}>{name}</li>)}</ul>}
        {tools.hidden.length > 0 && <><h4>{t('hiddenTools')}</h4><ul>{tools.hidden.map(name => <li key={name}>{name}</li>)}</ul></>}
      </>}
    </section>
    <section><h3>{t('plugins')}</h3>
      {plugins === null ? <p>{t('pluginUnavailable')}</p> : <>
        <h4>{t('loader')}</h4><PluginRows rows={plugins.global} t={t} />
        {plugins.presetUnavailable && <p>{t('presetUnavailable')}</p>}
        {preset && <><h4>{t(preset.source === 'default' ? 'defaultPreset' : 'sessionPreset', { preset: preset.id ?? t('notReported') })}</h4>
          {preset.activeModules !== undefined && <>
            <h5>{t('activeModules')}</h5>
            {preset.activeModules.length ? <ul>{preset.activeModules.map(name => <li key={name}>{name}</li>)}</ul> : <p>{t('noModules')}</p>}
            <h5>{t('presetDeclaration')}</h5>
          </>}
          {preset.state === 'configured' ? <PluginRows rows={preset.rows} t={t} />
            : <p>{t(preset.state === 'broken' ? 'presetBroken' : 'presetMissing')}</p>}
        </>}
      </>}
    </section>
  </>
}

function StatusRead({ sessionId, readStatus, t }: ConfigurationStatusInjected & { sessionId: SessionId | null; t: Translate }) {
  const [result, setResult] = useState<Result>({ status: 'loading' })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const snapshot = await readStatus(sessionId, controller.signal)
        if (!controller.signal.aborted) setResult({ status: 'ready', snapshot })
      } catch (error) {
        if (!controller.signal.aborted) setResult({ status: 'error' })
      }
    })()
    return () => { controller.abort() }
  }, [sessionId, readStatus, revision])
  return <>
    <button type="button" disabled={result.status === 'loading'} onClick={() => {
      setResult({ status: 'loading' })
      setRevision(value => value + 1)
    }}>{t(result.status === 'error' ? 'retry' : 'refreshStatus')}</button>
    {result.status === 'loading' && <p role="status">{t('statusLoading')}</p>}
    {result.status === 'error' && <p role="alert">{t('statusError')}</p>}
    {result.status === 'ready' && <StatusDetails snapshot={result.snapshot} t={t} />}
  </>
}

/**
 * Show the main conversation's configuration. With no main conversation, read the deployment.
 * @param props - renderer-owned Session list, locale and Remote read.
 * @returns the lazily mounted settings tab.
 */
export function EffectiveConfigurationTab({ useSessions, t, readStatus }: Props) {
  const sessions = useSessions(state => state.byId)
  const main = Object.values(sessions).filter(row => (row.retainedBy.mainView ?? 0) > 0)
  const [choice, setChoice] = useState<string>()
  const selected = main.find(row => row.id === choice) ?? (choice !== '' && main.length === 1 ? main[0] : undefined)
  return <div className={css.status}>
    {main.length === 0 ? <h3>{t('scopeDeployment')}</h3> : <label>{t('scopePicker')}
      <select value={selected?.id ?? ''} onChange={event => { setChoice(event.target.value) }}>
        <option value="">{t('scopeDeployment')}</option>
        {main.map(session => <option key={session.id} value={session.id}>{t('scopeSession', { session: session.displayTitle })}</option>)}
      </select>
    </label>}
    <StatusRead key={selected === undefined ? 'deployment' : 'session:' + selected.id} sessionId={selected?.id ?? null} readStatus={readStatus} t={t} />
  </div>
}
