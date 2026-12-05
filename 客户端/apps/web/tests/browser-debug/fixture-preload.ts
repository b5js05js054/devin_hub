/** Test-only shell boot for the authentic Web scaffold. Guest IPC uses the production preload. */
const { contextBridge } = require('electron') as { contextBridge: { exposeInMainWorld(key: string, value: object): void } }
import { createDesktopBrowserBridge } from '../../../desktop/src/preload-browser.ts'

const appOrigin = process.argv.find(value => value.startsWith('--debug-app-origin='))?.slice('--debug-app-origin='.length)
if ((process as NodeJS.Process & { isMainFrame: boolean }).isMainFrame && location.origin === appOrigin) {
  contextBridge.exposeInMainWorld('dshDesktop', { protocolVersion: 1, browser: createDesktopBrowserBridge() })
}
