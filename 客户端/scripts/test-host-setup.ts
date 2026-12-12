/** Prepare generated contracts and checked Host fixtures before the Remote Connection test project. */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'


/** @returns after Host contracts and the isolated test Host finish checked compilation. */
export default function setup(): void {
  const root = resolve(import.meta.dirname, '..')
  for (const args of [
    ['--import', 'tsx/esm', resolve(root, 'scripts/compile-referenced-projects.ts'), 'host-contracts'],
    [resolve(root, 'scripts/tsc-compat.ts'), '-b', 'tsconfig.test-host.json'],
  ]) {
    const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
    if (result.error !== undefined) throw result.error
    if (result.status !== 0) throw new Error(`test Host preparation exited with ${String(result.status ?? result.signal)}`)
  }
}
