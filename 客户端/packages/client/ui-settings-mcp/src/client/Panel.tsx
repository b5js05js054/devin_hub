/** MCP settings page with explicitly addressed connection and conversation operations. */
import { useState } from 'react'
import type { McpConnectionInput, McpConnectionView } from '@deepseek-ai/dsh-mcp-client/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ConnectionStatus } from './status.ts'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { Question, Templates, useAction, type TemplateActions } from './Operations.tsx'
import css from './Settings.module.css'

/** Operations provided by the scoped Remote client and the retained Session registry. */
export interface Actions extends TemplateActions {
  hooks: { connectionStatus: ConnectionStatus }
  refresh(signal?: AbortSignal): Promise<void>
  connect(input: McpConnectionInput, signal: AbortSignal): Promise<McpConnectionView>
  disconnect(gen: number): Promise<void>
  revoke(gen: number): Promise<boolean>
  root(gen: number, id: WorkspaceId | null): Promise<void>
  answer(gen: number, id: string, action: 'accept' | 'decline' | 'cancel', values: Record<string, string>): Promise<void>
  resources(gen: number, signal: AbortSignal): Promise<string[]>
  subscribe(gen: number, uri: string, enabled: boolean, signal: AbortSignal): Promise<void>
  tasks(gen: number, signal: AbortSignal): Promise<{ id: string; status: string }[]>
  cancelTask(gen: number, id: string, signal: AbortSignal): Promise<void>
}
type Props = PropsRuntime<'settings.section'> & PropsLocale<'settings.mcp'> & InjectFace<Actions>

/** Mount a single settings view over the owner-operated Host connection. */
export function Panel(props: Props) {
  const { t, refresh } = props
  const { view, failed: readError } = props.useConnectionStatus(state => state)
  const [endpoint, setEndpoint] = useState<string>(), [clientId, setClientId] = useState<string>()
  const [unconfirmed, setUnconfirmed] = useState(false)
  const action = useAction()
  const active = view?.phase === 'connected' || view?.phase === 'authorization' || view?.phase === 'connecting'
  const generation = view?.generation ?? 0
  return <div className={css.panel}>
    <div><h2>{t('title')}</h2><p>{t('scope')}</p></div>
    <label>{t('endpoint')}<input type="url" autoComplete="off" disabled={active || action.busy} value={active ? view.endpoint : endpoint ?? view?.endpoint ?? ''} onChange={e => setEndpoint(e.target.value)} /></label>
    <label>{t('clientId')}<input autoComplete="off" disabled={active || action.busy} value={active ? view.clientId : clientId ?? view?.clientId ?? ''} onChange={e => setClientId(e.target.value)} /></label>
    <p aria-live="polite">{t('state')} · {view ? t(view.phase) : t('loading')}</p>
    <div className={css.actions}>
      {!active && <button disabled={!view || action.busy || !(endpoint ?? view.endpoint)} onClick={() => { void action.run(async signal => {
        await props.connect({ endpoint: endpoint ?? view!.endpoint, clientId: clientId ?? view!.clientId }, signal)
        if (!signal.aborted) { setUnconfirmed(false); await refresh() }
      }) }}>{t(generation ? 'reconnect' : 'connect')}</button>}
      {active && <button disabled={action.busy} onClick={() => { void action.run(async signal => { await props.disconnect(generation); await refresh(signal) }) }}>{t('disconnect')}</button>}
      {view?.clientId && <button disabled={action.busy} onClick={() => { void action.run(async signal => {
        const confirmed = await props.revoke(generation); if (!signal.aborted) setUnconfirmed(!confirmed); await refresh(signal)
      }) }}>{t('revoke')}</button>}
      <button disabled={action.busy} onClick={() => { void action.run(refresh) }}>{t('refresh')}</button>
    </div>
    {view?.authorizationUrl && <a href={view.authorizationUrl} target="_blank" rel="noreferrer noopener">{t('authorize')}</a>}
    {unconfirmed && <p role="alert">{t('unconfirmed')}</p>}
    {(action.failed || readError) && <p role="alert">{t('error')}</p>}
    {view?.phase === 'connected' && <Connected key={generation} {...props} view={view} refresh={refresh} />}
  </div>
}

function Connected(props: Props & { view: McpConnectionView; refresh(signal: AbortSignal): Promise<void> }) {
  const { view, t, refresh } = props
  const gen = view.generation
  const sessions = props.useSessions(state => state.byId)
  const workspaces = props.useWorkspaces(state => state.items)
  const [workspace, setWorkspace] = useState(''), [uri, setUri] = useState('')
  const [resources, setResources] = useState<string[]>(), [tasks, setTasks] = useState<{ id: string; status: string }[]>()
  const selectedRoot = workspaces.find(row => row.workspaceId === workspace)
  const action = useAction()
  return <>
    {view.question && <Question key={view.question.id} question={view.question} t={t} answer={async (decision, values) => {
      await props.answer(gen, view.question!.id, decision, values); await props.refresh()
    }} />}
    {view.prompts && <Templates key={view.promptRevision} t={t} generation={gen} revision={view.promptRevision} list={props.list} preview={props.preview} add={props.add}
      sessions={Object.values(sessions).filter(row => (row.retainedBy.mainView ?? 0) > 0).map(row => ({ id: row.id, title: row.displayTitle }))} />}
    <section><h3>{t('sharing')}</h3><p>{view.root ?? t('none')}</p><label>{t('root')}<select value={workspace} onChange={e => setWorkspace(e.target.value)}>
      <option value="">{t('choose')}</option>{workspaces.map(row => <option value={row.workspaceId} key={row.workspaceId}>{row.path}</option>)}</select></label>
      <button disabled={!selectedRoot || action.busy} onClick={() => { if (selectedRoot) void action.run(async signal => { await props.root(gen, selectedRoot.workspaceId); await refresh(signal) }) }}>{t('share')}</button>
      {view.root && <button disabled={action.busy} onClick={() => { void action.run(async signal => { await props.root(gen, null); await refresh(signal) }) }}>{t('clear')}</button>}</section>
    {view.subscriptions && <section><h3>{t('subscriptions')}</h3><button disabled={action.busy} onClick={() => { void action.run(async signal => {
      const rows = await props.resources(gen, signal); if (!signal.aborted) setResources(rows)
    }) }}>{t('resources')}</button>
      {resources?.length === 0 && <p>{t('noItems')}</p>}
      {!!resources?.length && <label>{t('resource')}<select value={uri} onChange={e => setUri(e.target.value)}><option value="">{t('choose')}</option>{resources.map(item => <option key={item}>{item}</option>)}</select></label>}
      {view.subscription && <p>{view.subscription.uri} · {t('updates')} {view.subscription.updates}</p>}
      <button disabled={action.busy || (!uri && !view.subscription)} onClick={() => { void action.run(async signal => {
        await props.subscribe(gen, view.subscription?.uri ?? uri, !view.subscription, signal); await refresh(signal)
      }) }}>{t(view.subscription ? 'unsubscribe' : 'subscribe')}</button></section>}
    {view.taskList && <section><h3>{t('taskTitle')}</h3><button disabled={action.busy} onClick={() => { void action.run(async signal => {
      const rows = await props.tasks(gen, signal); if (!signal.aborted) setTasks(rows)
    }) }}>{t('tasks')}</button>{tasks?.length === 0 && <p>{t('noItems')}</p>}
      {tasks?.map(task => <p key={task.id}>{task.id} · {task.status} {view.taskCancel && ['working','input_required'].includes(task.status) && <button disabled={action.busy} onClick={() => {
        void action.run(async signal => { await props.cancelTask(gen, task.id, signal); const rows = await props.tasks(gen, signal); if (!signal.aborted) setTasks(rows) })
      }}>{t('cancelTask')}</button>}</p>)}</section>}
    {action.failed && <p role="alert">{t('error')}</p>}
  </>
}
