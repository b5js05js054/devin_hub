/** Pinned updater cache retirement uses private temporary files only. */
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppUpdater } from 'electron-updater'
import { expect, it, onTestFinished, vi } from 'vitest'
import { discardDesktopUpdate } from '../src/updates/discard.ts'
vi.mock('node:fs/promises', async original => ({ ...await original<typeof import('node:fs/promises')>(), rm: vi.fn((...args: Parameters<typeof fs.rm>) => original<typeof import('node:fs/promises')>().then(real => real.rm(...args))) }))

it('revokes pinned helper memory and records failed cache removal without restoring the target', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-discard-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const require = createRequire(new URL('../package.json', import.meta.url))
  const { DownloadedUpdateHelper } = require('electron-updater/out/DownloadedUpdateHelper.js') as { DownloadedUpdateHelper: new (root: string) => { readonly cacheDirForPendingUpdate: string; file: string | null; setDownloadedFile(...args: object[]): Promise<void> } }
  const helper = new DownloadedUpdateHelper(root)
  const file = join(helper.cacheDirForPendingUpdate, 'old.exe')
  await mkdir(helper.cacheDirForPendingUpdate)
  await writeFile(file, 'old installer')
  Object.assign(helper, { _file: file, _packageFile: file, versionInfo: {}, fileInfo: {}, _downloadedFileInfo: {} })
  const updater = { updateInfoAndProvider: {}, downloadedUpdateHelper: helper }
  vi.mocked(fs.rm).mockRejectedValueOnce(Object.assign(new Error('locked file'), { code: 'EPERM' }))
  try { await discardDesktopUpdate(updater as object as AppUpdater, join(root, 'logs')) } finally { vi.mocked(fs.rm).mockReset() }
  expect(helper.file).toBeNull()
  expect(updater.updateInfoAndProvider).toBeNull()
  expect(JSON.parse((await readFile(join(root, 'logs', 'update-cleanup.jsonl'), 'utf8')).trim())).toMatchObject({ operation: 'remove', path: file, code: 'EPERM' })
})
