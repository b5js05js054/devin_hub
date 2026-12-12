/** The Plugins tab binds renderer observations to presentation and keeps unsaved editor state local. */
import { useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-connector-account/client'
import { draftFromEntry, emptyDraft } from '../server-form.ts'
import type { ServerDraft } from '../types.ts'
import type { ConnectorsFace } from './controller.ts'
import { CONNECTORS } from './connectors.ts'
import { ConnectorsPage } from './ConnectorsPage.tsx'
import { ServerEditor } from './ServerEditor.tsx'
import css from './ConnectorsPage.module.css'

type Props = PropsRuntime<'plugins.tab'> & PropsRenderFactories & PropsLocale<'connectors'> & InjectFace<ConnectorsFace>
/** @param props - page-owned installation/navigation and renderer-injected observations. @returns the seven-app catalog and custom editor. */
export function ConnectorsTab(props: Props) {
  const { t } = props
  const state = props.useConnectors(value => value)
  const [editor, setEditor] = useState<{ readonly draft: ServerDraft; readonly revision: string; readonly id?: string }>()
  const [remove, setRemove] = useState<string>()
  const [install, setInstall] = useState<string>()
  const servers = state.servers.available ? state.servers.servers : []
  const revision = state.servers.available ? state.servers.revision : ''
  const installing = state.bundles.find(bundle => bundle.name === install)
  const version = installing?.installTarget?.version ?? process.env.DSH_CLIENT_VERSION
  const apps = CONNECTORS.map(connector => { const bundle = state.bundles.find(bundle => bundle.name === connector.packageName); return { ...connector, title: t(connector.id), installed: bundle?.availability !== undefined && bundle.availability !== 'missing', enabled: bundle?.enabled === true } })
  return <>
    <ConnectorsPage apps={apps} servers={servers.map(server => ({ name: server.name, enabled: server.state === 'on' }))} busy={state.busy}
      labels={{ title: t('title'), install: t('install'), open: t('open'), enable: t('enable'), disable: t('disable'), add: t('add'), custom: t('custom'), edit: t('edit'), remove: t('remove'), restart: t('restart'), probe: t('probe') }}
      install={setInstall} open={props.openPackage} setEnabled={(name, enabled) => { void (name.startsWith('@') ? props.switch(name, enabled) : props.enableServer(name, enabled, revision)) }}
      add={() => { if (state.servers.available) setEditor({ draft: emptyDraft(), revision }) }}
      edit={name => { const raw = servers.find(server => server.name === name)?.raw; if (raw !== undefined) setEditor({ draft: draftFromEntry(name, raw), revision, id: name }) }}
      remove={setRemove} restart={name => { void props.restart(name) }} probe={name => { void props.probe(name) }} />
    {state.servers.available ? servers.map(server => <div key={server.name}>{props.renderFactorySlot('connector.account', { account: 'mcp:' + server.name, presentation: 'section' })}</div>) : <p>{t('unavailable')}</p>}
    {state.failed ? <p role="alert" className={css.error}>{t('failed')}</p> : null}
    {state.probe === undefined ? null : <pre>{state.probe}</pre>}
    {editor === undefined ? null : <ServerEditor key={editor.id ?? ''} initial={editor.draft} editing={editor.id !== undefined} busy={state.busy} failed={state.failed} t={t} close={() => setEditor(undefined)} save={draft => { void props.save(draft, editor.revision, editor.id).then(ok => { if (ok) setEditor(undefined) }) }} />}
    {remove === undefined ? null : <Modal open title={t('remove')} closeLabel={t('close')} onClose={() => setRemove(undefined)}><p>{t('confirmRemove')}</p><Button disabled={state.busy} onClick={() => { void props.remove(remove, revision).then(ok => { if (ok) setRemove(undefined) }) }}>{t('remove')}</Button></Modal>}
    {install === undefined ? null : <Modal open title={t('install')} closeLabel={t('close')} onClose={() => setInstall(undefined)}><p>{apps.find(app => app.packageName === install)?.title}</p><Button disabled={version === undefined} onClick={() => { if (version === undefined) return; props.install({ spec: installing?.installTarget?.spec ?? install + '@' + version, version, title: apps.find(app => app.packageName === install)!.title }); setInstall(undefined) }}>{t('install')}</Button></Modal>}
  </>
}
