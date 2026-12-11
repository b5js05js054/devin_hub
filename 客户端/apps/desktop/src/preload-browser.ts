/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import type { AgentBrowserStatus } from '@deepseek-ai/dsh-browser-use'
import type { DesktopBrowserBridge, DesktopBrowserLeaseId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** @returns browser operations that expose neither IPC nor Electron objects. */
export function createDesktopBrowserBridge(): DesktopBrowserBridge {
  const links = new Map<DesktopBrowserLeaseId, Set<(url: string) => void>>()
  const statuses = new Map<DesktopBrowserLeaseId, Set<(status: AgentBrowserStatus) => void>>()
  ipcRenderer.on(DESKTOP_IPC.browserAgentStatus, (_event, value: unknown) => {
    if (typeof value !== 'object' || value === null || !('lease' in value) || !('sessionId' in value) || !('state' in value)
      || typeof value.lease !== 'string' || typeof value.sessionId !== 'string' || value.sessionId === ''
      || (value.state !== 'active' && value.state !== 'stopped')) return
    const status: AgentBrowserStatus = { lease: value.lease as DesktopBrowserLeaseId, sessionId: value.sessionId as AgentBrowserStatus['sessionId'], state: value.state }
    for (const callback of [...(statuses.get(status.lease) ?? [])]) {
      try { callback(status) }
      catch (error) { console.error('Desktop browser status handler failed', error) }
    }
  })
  ipcRenderer.on(DESKTOP_IPC.browserOpenRequested, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)
      || typeof request.lease !== 'string' || typeof request.url !== 'string') return
    for (const callback of [...(links.get(request.lease as DesktopBrowserLeaseId) ?? [])]) {
      try { callback(request.url) }
      catch (error) { console.error('Desktop browser link handler failed', error) }
    }
  })
  return {
    acquire: workspace => ipcRenderer.invoke(DESKTOP_IPC.browserAcquire, workspace) as ReturnType<DesktopBrowserBridge['acquire']>,
    release: lease => ipcRenderer.invoke(DESKTOP_IPC.browserRelease, lease) as Promise<void>,
    debug: (lease, request) => ipcRenderer.invoke(DESKTOP_IPC.browserDebug, lease, request) as ReturnType<NonNullable<DesktopBrowserBridge['debug']>>,
    authorize: (lease, sessionId) => ipcRenderer.invoke(DESKTOP_IPC.browserAgentAuthorize, lease, sessionId) as Promise<AgentBrowserStatus>,
    stop: lease => ipcRenderer.invoke(DESKTOP_IPC.browserAgentStop, lease) as Promise<AgentBrowserStatus>,
    agentStatus: lease => ipcRenderer.invoke(DESKTOP_IPC.browserAgentStatus, lease) as Promise<AgentBrowserStatus | undefined>,
    runAgent: (sessionId, requestId, commands) => ipcRenderer.invoke(DESKTOP_IPC.browserAgentRun, sessionId, requestId, commands) as ReturnType<NonNullable<DesktopBrowserBridge['runAgent']>>,
    cancelAgent: requestId => ipcRenderer.invoke(DESKTOP_IPC.browserAgentCancel, requestId) as Promise<void>,
    onAgentStatus(lease, listener) {
      let callbacks = statuses.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); statuses.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && statuses.get(lease) === callbacks) statuses.delete(lease)
      }
    },
    onOpenRequested(lease, listener) {
      let callbacks = links.get(lease)
      if (callbacks === undefined) { callbacks = new Set(); links.set(lease, callbacks) }
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (callbacks.size === 0 && links.get(lease) === callbacks) links.delete(lease)
      }
    },
  }
}
