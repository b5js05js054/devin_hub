/** User-authorized export of the Desktop shell's local diagnostic summary. */
import { extname, isAbsolute } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron'
import { summarizeCrashReports } from './crash-report.ts'
import type { DesktopBackendState } from './backend-controller.ts'
import type { DesktopUpdateState } from './ipc.ts'
import type { DesktopLocale, DesktopMessages } from './locale.ts'

interface ExportFacts {
  appVersion: string
  locale: DesktopLocale['id']
  backendPhase: DesktopBackendState['phase']
  updatePhase: DesktopUpdateState['phase']
  logsDirectory: string
}

interface ExportOptions {
  available(): boolean
  messages(): DesktopMessages
  show(options: MessageBoxOptions): Promise<MessageBoxReturnValue>
  chooseFile(title: string): Promise<string | undefined>
  facts(): ExportFacts
}

function releaseVersion(value: string | undefined): string | null {
  if (value === undefined || value.length > 40) return null
  return /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-(?:alpha|beta|rc)(?:\.\d{1,5})?)?$/u.test(value) ? value : null
}

async function renderSummary(facts: ExportFacts): Promise<string> {
  const summary = {
    schemaVersion: 1,
    appVersion: releaseVersion(facts.appVersion),
    platform: ['win32', 'darwin', 'linux'].includes(process.platform) ? process.platform : null,
    architecture: ['x64', 'arm64', 'ia32', 'arm'].includes(process.arch) ? process.arch : null,
    electronVersion: releaseVersion(process.versions.electron),
    nodeVersion: releaseVersion(process.versions.node),
    locale: facts.locale,
    backendPhase: facts.backendPhase,
    updatePhase: facts.updatePhase,
    crashReports: await summarizeCrashReports(facts.logsDirectory),
  }
  const serialized = JSON.stringify(summary, null, 2) + '\n'
  if (Buffer.byteLength(serialized) > 1024) throw new Error('Diagnostic summary exceeds the export byte limit.')
  return serialized
}

/** Owns one consent prompt, native destination selection and atomic JSON save at a time. */
export class DesktopDiagnosticExport {
  private pending: Promise<void> | undefined

  /** @param options - Live Desktop state and window-owned user decisions. */
  constructor(private readonly options: ExportOptions) {}

  /** @returns Completion of the current export or its cancellation. Concurrent clicks share that operation. */
  show(): Promise<void> {
    return this.pending ??= this.run().finally(() => { this.pending = undefined })
  }

  private async run(): Promise<void> {
    const options = this.options
    if (!options.available()) return
    const messages = options.messages()
    try {
      const { response } = await options.show({
        type: 'question', title: messages.diagnosticExportMenu, message: messages.diagnosticExportQuestion,
        detail: messages.diagnosticExportScope, buttons: [messages.cancel, messages.diagnosticExportChoose],
        defaultId: 0, cancelId: 0, noLink: true,
      })
      if (response !== 1 || !options.available()) return
      const destination = await options.chooseFile(messages.diagnosticExportMenu)
      if (destination === undefined || !options.available()) return
      if (!isAbsolute(destination) || /^[\\/]{2}/u.test(destination) || extname(destination).toLowerCase() !== '.json') {
        throw new Error('Expected a local JSON file path.')
      }
      const summary = await renderSummary(options.facts())
      if (!options.available()) return
      await writeFileAtomic(destination, summary, { mode: 0o600, dirMode: 0o700 })
    } catch (_error) {
      // Native and filesystem errors may include credentials, private paths or raw log text.
      if (options.available()) await options.show({ type: 'error', title: messages.diagnosticExportMenu,
        message: messages.diagnosticExportFailed, buttons: [messages.updateAcknowledge] })
      return
    }
    if (options.available()) await options.show({ type: 'info', title: messages.diagnosticExportMenu,
      message: messages.diagnosticExportSaved, buttons: [messages.updateAcknowledge] })
  }
}
