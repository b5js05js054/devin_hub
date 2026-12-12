/**
 * Host transport for Web client graph changes and rebuilt bundles. One interval
 * stat-polls every graph row's client bundle (polling by design: network mounts
 * deliver no inotify events), reports changes through
 * `clientModules.rebuilt(id)`, and serves the `/plugins/events` SSE channel
 * broadcasting graph/rebuilt frames to the browser half (src/client/).
 * The Web composition mounts this transport for live graph updates;
 * a development rebuild watcher also supplies bundle changes.
 */
import { statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// Type imports carry the clientModules/webServer Context merges.
import type { ClientArtifactBaseline, WebBootGraph } from '@deepseek-ai/dsh-client-modules'
import type { PeerAdmission, PeerScope } from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { PluginsEventFrame } from './events.ts'
import { EVENTS_ENDPOINT } from './events.ts'

export type { PluginsEventFrame } from './events.ts'
export { EVENTS_ENDPOINT } from './events.ts'

/** Cordis plugin name. */
export const name = 'client-hmr'

/** Required services: the client graph and Web route registry. */
export const inject = ['clientModules', 'webServer']

/** Plugin config, validated by the same-named schemastery schema. */
export interface Config {
  /** Bundle stat-poll interval in milliseconds (default 500, the build-side watcher's polling default). */
  pollIntervalMs?: number
}

export const Config: z<Config> = z.object({
  pollIntervalMs: z.number().step(1).min(1).default(500),
})

/** Serialize one frame as an SSE data line. */
function sseData(frame: PluginsEventFrame): string {
  return `data: ${JSON.stringify(frame)}\n\n`
}

type AdmittedRequest = Extract<PeerAdmission, { readonly peer: PeerScope }>

type WatchedBundleStat = Omit<ClientArtifactBaseline, 'path'>

type WatchedBundle = {
  -readonly [K in keyof ClientArtifactBaseline]: ClientArtifactBaseline[K]
} & { dirty: boolean }

/** Snapshot the executable bundle metadata that drives reloads. */
function bundleStat(path: string): WatchedBundleStat {
  const bundle = statSync(path)
  return { mtimeMs: bundle.mtimeMs, ctimeMs: bundle.ctimeMs, size: bundle.size }
}

/** Whether the executable bundle metadata is unchanged since its last publication. */
function sameBundleStat(left: WatchedBundleStat, right: WatchedBundleStat): boolean {
  return left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs
    && left.size === right.size
}

/**
 * Mount bundle watches and graph/rebuilt SSE delivery.
 * @param ctx - host plugin context carrying clientModules and webServer.
 * @param config - validated {@link Config}.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery's .default() guarantees the field is set after validation.
  const pollIntervalMs = config.pollIntervalMs as number

  // --- bundle watch: one HMR-owned stat poll ------------------------------
  const watched = new Map<string, WatchedBundle>()

  const publish = (id: string, watch: WatchedBundle, current: WatchedBundleStat): void => {
    try {
      ctx.clientModules.rebuilt(id)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        watch.dirty = true
        return
      }
      ctx.logger.warn(error)
    }
    watch.mtimeMs = current.mtimeMs
    watch.ctimeMs = current.ctimeMs
    watch.size = current.size
    watch.dirty = false
  }

  const watchRow = (id: string, baseline: ClientArtifactBaseline): void => {
    const watch: WatchedBundle = { ...baseline, dirty: false }
    watched.set(id, watch)
    let current: WatchedBundleStat
    try {
      current = bundleStat(baseline.path)
    } catch (error) {
      watch.dirty = true
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') ctx.logger.warn(error)
      return
    }
    // The module host captured its baseline before reading the bytes in the
    // startup batch. Only a mismatch crosses into generation publication.
    if (!sameBundleStat(current, watch)) publish(id, watch, current)
  }

  const pollWatches = (): void => {
    for (const [id, watch] of watched) {
      let current: WatchedBundleStat
      try {
        current = bundleStat(watch.path)
      } catch (error) {
        watch.dirty = true
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') ctx.logger.warn(error)
        continue
      }
      if (!watch.dirty && sameBundleStat(current, watch)) continue
      // Stat-before-publication preserves a detectable older baseline for
      // writes that land during the read. The preset stamps the entry after
      // sibling chunks, so a completed build supplies the final stat change.
      publish(id, watch, current)
    }
  }

  // Diff the watch set against the current graph: drop watches for removed
  // rows (or rows whose bundle path moved), add watches for new rows.
  const syncWatches = (): void => {
    const rows = new Map<string, ClientArtifactBaseline>()
    for (const row of ctx.clientModules.graph().entries) {
      const watch = ctx.clientModules.artifactBaseline(row.id)
      if (watch !== undefined) rows.set(row.id, watch)
    }
    for (const [id, watch] of watched) {
      if (rows.get(id)?.path === watch.path) continue
      watched.delete(id)
    }
    for (const [id, watch] of rows) {
      if (!watched.has(id)) watchRow(id, watch)
    }
  }

  ctx.effect(() => {
    // Initial sync covers rows already in the graph; the subscription covers
    // rows arriving later (boot-window activations, including this plugin's
    // own row; bootstrap revisions also reach page diagnostics).
    syncWatches()
    const unsubscribe = ctx.clientModules.onGraphChanged(syncWatches)
    const timer = setInterval(pollWatches, pollIntervalMs)
    timer.unref()
    return () => {
      unsubscribe()
      clearInterval(timer)
      watched.clear()
    }
  }, 'client-hmr: bundle watches')

  const graphFor = (admission: AdmittedRequest | undefined): WebBootGraph => {
    if (admission === undefined || admission.purpose === 'api') return ctx.clientModules.graph()
    return ctx.clientModules.graphForPrincipal(admission.peer.principal)
  }

  // Only the current authenticated request can replace the safe bootstrap graph.
  ctx.on('webserver/index-inject', (table, request) => {
    if (request === undefined) return
    const admission = ctx.get('connection')?.admit(request)
    if (admission === undefined || 'rejection' in admission || admission.peer.signal.aborted) return
    for (const row of table) {
      if (row.kind !== 'global' || row.name !== '__DSH_BOOT__') continue
      row.value = graphFor(admission)
      return
    }
  })

  // --- /plugins/events SSE channel ----------------------------------------
  const connections = new Map<ServerResponse, {
    readonly request: IncomingMessage
    readonly peer: PeerScope | undefined
    readonly detach: () => void
  }>()

  const retire = (res: ServerResponse): void => {
    const state = connections.get(res)
    if (state === undefined) return
    state.detach()
    if (!res.destroyed && !res.writableEnded) res.end(sseData({ type: 'graph', graph: ctx.clientModules.graph() }))
  }

  const current = (res: ServerResponse): AdmittedRequest | undefined | false => {
    const state = connections.get(res)
    if (state === undefined) return false
    const connection = ctx.get('connection')
    if (state.peer === undefined && connection === undefined) return undefined
    const admission = connection?.admit(state.request)
    if (admission === undefined || 'rejection' in admission || admission.peer.signal.aborted
      || admission.peer.id !== state.peer?.id) {
      retire(res)
      return false
    }
    return admission
  }

  const publishGraph = (): void => {
    for (const res of connections.keys()) {
      const admission = current(res)
      if (admission === false) continue
      res.write(sseData({ type: 'graph', graph: graphFor(admission) }))
    }
  }

  const connect = (req: IncomingMessage, res: ServerResponse): void => {
    const admission = ctx.get('connection')?.admit(req)
    if (admission !== undefined && 'rejection' in admission) {
      res.writeHead(admission.rejection, { 'cache-control': 'no-store' })
      res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
      return
    }
    const peer = admission?.peer
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'connection': 'keep-alive',
    })
    // Comment lines flush the channel without creating a client event.
    res.write(': connected\n\n')
    const revoked = (): void => { retire(res) }
    const detach = (): void => {
      connections.delete(res)
      peer?.signal.removeEventListener('abort', revoked)
      res.off('close', detach)
    }
    connections.set(res, { request: req, peer, detach })
    res.on('close', detach)
    peer?.signal.addEventListener('abort', revoked, { once: true })
    if (peer?.signal.aborted) { retire(res); return }
    res.write(sseData({ type: 'graph', graph: graphFor(admission) }))
  }

  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register({
      kind: 'exact',
      path: EVENTS_ENDPOINT,
      handler: (req, res) => {
        // Named routes match ahead of the carrier's method gate; keep the old
        // global 405 semantics for non-GET hits on this endpoint.
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405)
          res.end()
          return
        }
        connect(req, res)
      },
    })
    const unsubscribeGraph = ctx.clientModules.onGraphChanged(publishGraph)
    const unsubscribe = ctx.clientModules.onRebuilt((id, rev) => {
      const line = sseData({ type: 'rebuilt', id, rev })
      for (const res of connections.keys()) if (current(res) !== false) res.write(line)
    })
    return () => {
      unsubscribeGraph()
      unsubscribe()
      disposeRoute()
      for (const [res, state] of connections) { state.detach(); res.destroy() }
      connections.clear()
    }
  }, 'client-hmr: /plugins/events channel')
}
