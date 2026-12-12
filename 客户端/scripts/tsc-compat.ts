/**
 * Start the official TypeScript compiler selected by DSH_TYPESCRIPT_COMPILER.
 * Unset or empty selects TypeScript 6 on every machine; typescript7 is opt-in and must be installed.
 * Compiler API imports continue to use the separate TypeScript 6 dependency.
 * This entry runs under plain Node and uses only erasable syntax and node: imports.
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Official compiler implementations supported by this checkout. */
export type TypeScriptCompiler = 'typescript6' | 'typescript7'

const implementations = {
  typescript6: { package: 'typescript', nodeArguments: ['--max-old-space-size=4096'] },
  typescript7: { package: 'typescript7', nodeArguments: [] },
} as const

/**
 * Resolve a compiler name without depending on CI or changing the environment.
 * @param env - Environment carrying the optional DSH_TYPESCRIPT_COMPILER name.
 * @returns TypeScript 6 when unset or empty, otherwise the explicitly named official compiler.
 * @throws If the name is not typescript6 or typescript7.
 */
export function resolveCompiler(env: NodeJS.ProcessEnv = process.env): TypeScriptCompiler {
  const requested = env.DSH_TYPESCRIPT_COMPILER
  if (requested === undefined || requested === '') return 'typescript6'
  if (requested === 'typescript6' || requested === 'typescript7') return requested
  throw new Error(
    `tsc-compat: DSH_TYPESCRIPT_COMPILER=${JSON.stringify(requested)} names no compiler;`
    + ' expected typescript6 or typescript7',
  )
}

/**
 * Resolve once at a command entry and propagate that name to its child processes.
 * @param env - Command environment; receives the resolved DSH_TYPESCRIPT_COMPILER name.
 * @returns The selected compiler.
 * @throws As resolveCompiler; invalid selections leave the environment unchanged.
 */
export function resolveCommandCompiler(env: NodeJS.ProcessEnv = process.env): TypeScriptCompiler {
  const compiler = resolveCompiler(env)
  env.DSH_TYPESCRIPT_COMPILER = compiler
  return compiler
}

/**
 * Locate a compiler through its exported manifest and preserve each compiler argument as one argv entry.
 * TypeScript 6 keeps the existing 4 GiB compiler heap limit; TypeScript 7 needs no V8 heap override.
 * @param compiler - Official implementation already selected by the calling command.
 * @param compilerArguments - Arguments after tsc, without shell quoting.
 * @returns Arguments for process.execPath; no compiler fallback or checking flags are added.
 * @throws If the selected package is unavailable or declares no tsc launcher.
 */
export function implementationArgs(compiler: TypeScriptCompiler, compilerArguments: readonly string[]): string[] {
  const implementation = implementations[compiler]
  let manifestPath: string
  try {
    manifestPath = fileURLToPath(import.meta.resolve(`${implementation.package}/package.json`))
  } catch (error) {
    throw new Error(
      `tsc-compat: cannot resolve ${implementation.package}; install workspace dependencies before selecting ${compiler}`,
      { cause: error },
    )
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { bin?: Readonly<Record<string, string>> }
  const launcher = manifest.bin?.tsc
  if (launcher === undefined) throw new Error(`tsc-compat: ${implementation.package} declares no tsc command`)
  return [...implementation.nodeArguments, resolve(dirname(manifestPath), launcher), ...compilerArguments]
}

/**
 * Run the selected compiler without a shell, preserving its diagnostics and nonzero exit status.
 * POSIX replaces this process where supported; Windows runs a synchronous child with inherited streams.
 * @param compilerArguments - Arguments after the command, exactly as tsc receives them.
 */
export function runSelectedCompiler(compilerArguments: readonly string[]): void {
  try {
    const compiler = resolveCommandCompiler()
    const args = implementationArgs(compiler, compilerArguments)
    if (process.platform !== 'win32' && process.execve !== undefined) {
      process.execve(process.execPath, [process.execPath, ...args])
    }
    const result = spawnSync(process.execPath, args, { stdio: 'inherit', shell: false })
    if (result.error !== undefined) throw result.error
    if (result.signal !== null) console.error(`tsc-compat: ${compiler} terminated with ${result.signal}`)
    process.exitCode = result.status ?? 1
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

if (import.meta.main) runSelectedCompiler(process.argv.slice(2))
