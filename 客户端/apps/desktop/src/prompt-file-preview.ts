/** Native, read-only file previews for the Desktop application document. */

import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { readPrimaryRuntime, workspaceDependencyPaths } from '@deepseek-ai/dsh-tool-workspace-dependencies'
import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { DESKTOP_IPC, type DesktopPromptFileResult } from './ipc.ts'

const MAX_TEXT_BYTES = 1024 * 1024
const HELPER_TIMEOUT_MS = 5_000

async function preview(primaryRuntime: string, file: string): Promise<DesktopPromptFileResult> {
  if (!isAbsolute(file) || !['.md', '.zip'].includes(extname(file).toLowerCase())) return { kind: 'error', code: 'invalid-file' }
  if (!isAbsolute(primaryRuntime)) return { kind: 'error', code: 'unavailable' }
  const { python } = workspaceDependencyPaths(primaryRuntime, await readPrimaryRuntime(primaryRuntime))
  const toolsRoot = app.isPackaged ? join(process.resourcesPath, 'runtime') : join(app.getAppPath(), 'resources')
  const helper = join(toolsRoot, 'prompt-tools', 'read_prompt.py')
  // Python itself also exits 2 when its script is missing or unreadable.
  await access(helper, constants.R_OK)
  return new Promise((resolve) => {
    execFile(python, ['-I', '-B', helper, file], {
      encoding: 'buffer', shell: false, windowsHide: true, cwd: primaryRuntime,
      env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
      timeout: HELPER_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_TEXT_BYTES + 1,
    }, (error, output) => {
      // The extra byte also identifies stdout overflow when execFile truncates the buffer.
      if (output.byteLength > MAX_TEXT_BYTES || error?.code === 3) {
        resolve({ kind: 'error', code: 'too-large' })
        return
      }
      if (error !== null) {
        resolve({ kind: 'error', code: error.code === 2 ? 'invalid-file' : 'unavailable' })
        return
      }
      try {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(output)
        resolve({ kind: 'selected', name: basename(file), text })
      } catch (_error) {
        resolve({ kind: 'error', code: 'unavailable' })
      }
    })
  })
}

/**
 * Register the file picker for the current local application window.
 * @param assertSender - Checks the originating renderer and returns the owning window.
 * @param primaryRuntime - Desktop's bundled interpreter payload.
 */
export function installDesktopPromptFilePicker(
  assertSender: (event: IpcMainInvokeEvent) => BrowserWindow, primaryRuntime: string,
): void {
  const pending = new WeakSet<BrowserWindow>()
  ipcMain.handle(DESKTOP_IPC.promptFilesPick, async (event, ...args: unknown[]): Promise<DesktopPromptFileResult> => {
    const window = assertSender(event)
    if (args.length !== 0) return { kind: 'error', code: 'invalid-file' }
    if (pending.has(window)) return { kind: 'error', code: 'unavailable' }
    pending.add(window)
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog(window, {
        properties: ['openFile'], filters: [{ name: 'Markdown / ZIP', extensions: ['md', 'zip'] }],
      })
      if (canceled || filePaths[0] === undefined) return { kind: 'cancelled' }
      assertSender(event)
      const result = await preview(primaryRuntime, filePaths[0])
      assertSender(event)
      return result
    } catch (_error) {
      // Native failures can carry paths and document data. IPC exposes only the category.
      return { kind: 'error', code: 'unavailable' }
    } finally {
      pending.delete(window)
    }
  })
}
