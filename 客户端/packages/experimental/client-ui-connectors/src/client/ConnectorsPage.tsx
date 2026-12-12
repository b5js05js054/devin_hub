/** Connector catalog presentation; installation and server changes require explicit user gestures. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './ConnectorsPage.module.css'

/** A catalog item with the current installation state. */
export interface AppView { readonly id: string; readonly title: string; readonly packageName: string; readonly installed: boolean; readonly enabled: boolean }
/** Already-localized controls of the catalog. */
export interface PageLabels { readonly title: string; readonly install: string; readonly open: string; readonly enable: string; readonly disable: string; readonly add: string; readonly custom: string; readonly edit?: string; readonly remove?: string; readonly restart?: string; readonly probe?: string }
/** Render one app or custom server without subscribing or touching Host services. @param props - snapshots, localized copy and user actions. @returns the catalog and individually managed rows. */
export function ConnectorsPage(props: { readonly apps: readonly AppView[]; readonly servers: readonly { readonly name: string; readonly enabled: boolean }[]; readonly labels: PageLabels; readonly busy?: boolean;
  readonly install: (name: string) => void; readonly open: (name: string) => void; readonly setEnabled: (name: string, enabled: boolean) => void; readonly add: () => void; readonly edit?: (name: string) => void; readonly remove?: (name: string) => void; readonly restart?: (name: string) => void; readonly probe?: (name: string) => void }) {
  const { labels } = props
  return <section className={css.page}>
    <div className={css.heading}><h2>{labels.title}</h2><Button variant="outline" disabled={props.busy} onClick={props.add}>{labels.add}</Button></div>
    <div className={css.apps}>{props.apps.map(app => <article key={app.id} className={css.app}>
      <h3>{app.title}</h3>
      <div className={css.actions}>{app.installed
        ? <><Button disabled={props.busy} variant="outline" onClick={() => props.open(app.packageName)}>{labels.open}</Button><Button disabled={props.busy} onClick={() => props.setEnabled(app.packageName, !app.enabled)}>{app.enabled ? labels.disable : labels.enable}</Button></>
        : <Button disabled={props.busy} variant="outline" onClick={() => props.install(app.packageName)}>{labels.install}</Button>}</div>
    </article>)}</div>
    <h3>{labels.custom}</h3>
    {props.servers.map(server => <article className={css.server} key={server.name}><strong>{server.name}</strong><div className={css.actions}>
      <Button disabled={props.busy} onClick={() => props.setEnabled(server.name, !server.enabled)}>{server.enabled ? labels.disable : labels.enable}</Button>
      {props.edit === undefined ? null : <Button disabled={props.busy} onClick={() => props.edit?.(server.name)}>{labels.edit}</Button>}
      {props.restart === undefined ? null : <Button disabled={props.busy || !server.enabled} onClick={() => props.restart?.(server.name)}>{labels.restart}</Button>}
      {props.probe === undefined ? null : <Button disabled={props.busy} onClick={() => props.probe?.(server.name)}>{labels.probe}</Button>}
      {props.remove === undefined ? null : <Button disabled={props.busy} onClick={() => props.remove?.(server.name)}>{labels.remove}</Button>}
    </div></article>)}
  </section>
}
