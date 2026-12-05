/** Stage the self-contained optional prompts supplied with Desktop. */
import { constants, copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DESKTOP_PROMPT_BUNDLE } from '../src/prompt-bundle.ts'

/**
 * Copy the prompt plugin and its assets into the installation-owned runtime.
 * @param root - Disposable Desktop runtime project with its CLI materialized.
 * @returns Package name included in the runtime inventory.
 */
export function stageDesktopPromptBundle(root: string): string {
  const source = resolve(import.meta.dirname, '..', 'bundled-plugins', DESKTOP_PROMPT_BUNDLE)
  const bundle = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as {
    name: string
    version: string
    files: string[]
    dsh: { workflowPresets: Record<string, string> }
  }
  if (bundle.name !== DESKTOP_PROMPT_BUNDLE || typeof bundle.version !== 'string') {
    throw new Error(`desktop runtime: invalid prompt bundle manifest in ${source}`)
  }
  const anchor = join(root, 'package.json')
  const manifest = JSON.parse(readFileSync(anchor, 'utf8')) as { dependencies?: Record<string, string> }
  const destination = join(root, 'node_modules', DESKTOP_PROMPT_BUNDLE)
  mkdirSync(destination)
  for (const entry of bundle.files) {
    const to = join(destination, entry)
    mkdirSync(dirname(to), { recursive: true })
    cpSync(join(source, entry), to, { recursive: true, force: false, errorOnExist: true })
  }
  // Keep the installed plugin relocatable and preserve filenames used by existing profiles.
  for (const [name, sourcePath] of Object.entries(bundle.dsh.workflowPresets)) {
    const file = 'prompts/' + name
    const to = join(destination, file)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(resolve(source, sourcePath), to, constants.COPYFILE_EXCL)
    bundle.dsh.workflowPresets[name] = './' + file
    bundle.files.push(file)
  }
  writeFileSync(join(destination, 'package.json'), JSON.stringify(bundle, undefined, 2) + '\n', { flag: 'wx' })
  manifest.dependencies = { ...manifest.dependencies, [bundle.name]: bundle.version }
  writeFileSync(anchor, JSON.stringify(manifest, undefined, 2) + '\n')
  return bundle.name
}
