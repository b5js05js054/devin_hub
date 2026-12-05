/** Minimal native test shell for the real shipped Web composition and real isolated guest. */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { DesktopBrowserGuests } from '../../../desktop/lib/types/browser-guests.js'
import { DESKTOP_IPC } from '../../../desktop/lib/types/ipc.js'
const { app, BrowserWindow, ipcMain } = createRequire(fileURLToPath(new URL('../../../desktop/package.json', import.meta.url)))('electron')
const address = process.env.TEST_DEBUG_APP
const origin = new URL(address).origin
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1550, height: 950, show: false, webPreferences: {
    preload: process.env.TEST_DEBUG_PRELOAD, additionalArguments: ['--debug-app-origin=' + origin],
    sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: true,
  } })
  const guests = new DesktopBrowserGuests(() => origin)
  const sender = event => {
    if (event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame || new URL(event.senderFrame.url).origin !== origin) {
      throw new Error('not the fixture application')
    }
  }
  ipcMain.handle(DESKTOP_IPC.browserAcquire, (event, workspace) => { sender(event); return guests.acquire(event.sender, workspace) })
  ipcMain.handle(DESKTOP_IPC.browserRelease, (event, id) => { sender(event); return guests.release(event.sender, id) })
  guests.bindDebugIpc(sender)
  guests.bind(window, () => () => {})
  // Apply the shipped guest's DevTools-window setting in this unpackaged test host.
  window.webContents.on('will-attach-webview', (_event, preferences) => { preferences.devTools = false })
  await window.loadURL(address)
  app.on('window-all-closed', () => app.quit())
}).catch(error => { console.error(error); app.exit(1) })
