/** Validate the assembled application, including native Office conversion outside ASAR. */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { readPrimaryRuntime, workspaceDependencyPaths } from '@deepseek-ai/dsh-tool-workspace-dependencies'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const application = windows ? join(artifacts, 'win-unpacked')
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', 'BaiLan.app', 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
const executable = windows ? join(application, 'BaiLan.exe') : join(application, 'MacOS', 'BaiLan')
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(application)
const primaryRuntime = join(resources, 'runtime', 'primary-runtime')
const { python } = workspaceDependencyPaths(primaryRuntime, await readPrimaryRuntime(primaryRuntime))
const helper = join(resources, 'runtime', 'prompt-tools', 'read_prompt.py')
const document = resolve(import.meta.dirname, '../resources/prompt-presets/deepseek.md')
const { stdout } = await promisify(execFile)(python, ['-I', '-B', helper, document], { encoding: 'buffer', timeout: 10_000, windowsHide: true })
if (!stdout.equals(await readFile(document))) throw new Error('packaged Desktop prompt preview changed the selected text')
console.log('packaged Desktop: bundled Python returned the selected Markdown verbatim')
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
