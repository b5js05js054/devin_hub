import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { removeFixtureSafely } from './test-fixture-cleanup.ts'

const entry = resolve(import.meta.dirname, 'tsc-compat.ts')

function project(source: string): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tsc-compat-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  const directory = join(root, 'project & literal space')
  mkdirSync(directory)
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module' }))
  writeFileSync(join(directory, 'index.ts'), source)
  writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2024', module: 'NodeNext', strict: true, noEmit: true, types: [] },
    files: ['index.ts'],
  }))
  return directory
}

function runCompiler(args: readonly string[], overrides: Record<string, string> = {}, launcher = entry) {
  const env = { ...process.env }
  delete env.DSH_TYPESCRIPT_COMPILER
  return spawnSync(process.execPath, [launcher, ...args], {
    cwd: import.meta.dirname, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 30_000,
  })
}

describe('TypeScript compatibility command', () => {
  it('defaults to checked TypeScript 6 on local and CI machines and preserves a literal project path', () => {
    const directory = project('export const value: number = 42\n')
    for (const machine of [{}, { CI: 'true' }]) {
      const result = runCompiler(['-p', directory, '--pretty', 'false'], machine)
      expect(result.error).toBeUndefined()
      expect(result.signal).toBeNull()
      expect(result.status, result.stdout + result.stderr).toBe(0)
    }
    const version = runCompiler(['--version'])
    expect(version.status, version.stdout + version.stderr).toBe(0)
    expect(version.stdout).toMatch(/^Version 6\./)
  })

  it('forwards semantic diagnostics and the compiler failure exit code without disabling checking', () => {
    const directory = project('export const value: number = "invalid"\n')
    const result = runCompiler(['-p', directory, '--pretty', 'false'], { DSH_TYPESCRIPT_COMPILER: 'typescript6' })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    expect(result.status).toBe(2)
    expect(result.stdout).toContain('index.ts(1,14): error TS2322')
  })

  it('rejects an unknown compiler selection without starting a compiler', () => {
    const result = runCompiler(['--version'], { DSH_TYPESCRIPT_COMPILER: 'ts6' })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('DSH_TYPESCRIPT_COMPILER="ts6"')
    expect(result.stderr).toContain('expected typescript6 or typescript7')
  })

  it('reports the missing selected TypeScript 7 package instead of silently using TypeScript 6', () => {
    const isolated = project('export const value: number = 42\n')
    const launcher = join(isolated, 'tsc-compat.ts')
    copyFileSync(entry, launcher)
    const result = runCompiler(['--version'], { DSH_TYPESCRIPT_COMPILER: 'typescript7' }, launcher)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('cannot resolve typescript7')
    expect(result.stderr).toContain('install workspace dependencies')
  })

  it('starts the installed official TypeScript 7 compiler only when explicitly selected', () => {
    const env = { DSH_TYPESCRIPT_COMPILER: 'typescript7' }
    const version = runCompiler(['--version'], env)
    expect(version.error).toBeUndefined()
    expect(version.status, version.stdout + version.stderr).toBe(0)
    expect(version.stdout).toMatch(/^Version 7\./)
    const result = runCompiler(['-p', project('export const value: number = 42\n'), '--pretty', 'false'], env)
    expect(result.error).toBeUndefined()
    expect(result.status, result.stdout + result.stderr).toBe(0)
  })
})
