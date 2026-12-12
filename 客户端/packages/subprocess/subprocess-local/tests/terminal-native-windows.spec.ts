import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import { createProcessInspector } from '../src/process-inspector.ts'
import type { ProcessIdentity, ProcessInspector } from '../src/process-inspector.ts'

const helperBudgetMs = 30_000
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const hostScript = fileURLToPath(new URL('./fixtures/terminal-native-host.ts', import.meta.url))

interface OwnedTree { root: number; descendant: number }

function parseTree(text: string): OwnedTree {
  const value: unknown = JSON.parse(text)
  if (typeof value !== 'object' || value === null || !('root' in value) || !('descendant' in value)
    || typeof value.root !== 'number' || typeof value.descendant !== 'number'
    || !Number.isSafeInteger(value.root) || !Number.isSafeInteger(value.descendant)
    || value.root <= 0 || value.descendant <= 0 || value.root === value.descendant) {
    throw new Error(`invalid owned terminal tree: ${text}`)
  }
  return { root: value.root, descendant: value.descendant }
}

async function captureTree(inspector: ProcessInspector, pid: number): Promise<ProcessIdentity[]> {
  return vi.waitFor(() => {
    const tree = inspector.snapshot().tree(pid)
    if (!tree.some(member => member.pid === pid)) throw new Error(`owned process ${pid} is not observable`)
    return tree
  }, { interval: 25, timeout: 5_000 })
}

async function assertGone(inspector: ProcessInspector, identities: ProcessIdentity[]): Promise<void> {
  await vi.waitFor(() => {
    const alive = identities.filter(identity => inspector.isAlive(identity))
    expect(alive, 'the exact processes created by this scenario must be absent').toEqual([])
  }, { interval: 25, timeout: 5_000 })
}

async function runNative(mode: 'terminate' | 'dispose'): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), `dsh-native-pty-${mode}-`))
  const launch = resolveExampleLaunch({
    srcBin: hostScript,
    libBin: hostScript,
    tsconfigPath: join(repoRoot, 'tsconfig.base.json'),
    sourceImport: 'tsx/esm',
    configArgs: [mode, root],
  })
  const child = spawn(launch.command, launch.args, {
    cwd: repoRoot, env: { ...process.env, ...launch.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-16_384) })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_192) })
  const inspector = createProcessInspector()
  let owned: ProcessIdentity[] = []
  let exited = false
  let phase = 'capture-helper-identity'
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => { exited = true; resolveExit({ code, signal }) })
  })
  void exit.catch(() => {})
  let cancelDeadline: (() => void) | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`native PTY ${mode} helper exceeded ${helperBudgetMs}ms; ${stderr}`)) }, helperBudgetMs)
    cancelDeadline = () => { clearTimeout(timer) }
  })
  const scenario = async (): Promise<void> => {
    if (child.pid === undefined) throw new Error('native terminal helper has no process id')
    owned = await captureTree(inspector, child.pid)
    phase = 'write-start-gate'
    await writeFile(join(root, 'start'), 'start')
    phase = 'wait-native-tree-publication'
    const tree = await vi.waitFor(async () => parseTree(await readFile(join(root, 'tree.json'), 'utf8')), {
      interval: 25, timeout: 5_000,
    })
    phase = 'capture-native-process-identities'
    const nativeTree = await captureTree(inspector, tree.root)
    const direct = nativeTree.find(member => member.pid === tree.root)
    const descendant = nativeTree.find(member => member.pid === tree.descendant)
    if (direct === undefined || descendant === undefined) throw new Error('native terminal did not publish its owned descendants')
    owned = [...owned, ...nativeTree, ...await captureTree(inspector, child.pid)]
    expect(inspector.isAlive(direct)).toBe(true)
    expect(inspector.isAlive(descendant)).toBe(true)
    phase = 'write-proceed-gate'
    await writeFile(join(root, 'proceed'), 'terminate the still-running owned terminal')
    phase = 'wait-cleanup-receipt'
    const cleaned: unknown = await vi.waitFor(async (): Promise<unknown> => JSON.parse(await readFile(join(root, 'cleaned.json'), 'utf8')), {
      interval: 25, timeout: 5_000,
    })
    expect(cleaned).toMatchObject({ pid: tree.root })
    phase = 'verify-owned-native-processes-gone'
    await assertGone(inspector, [direct, descendant])
    // OS-process absence is insufficient: a retained node-pty worker or pipe prevents this natural exit.
    phase = 'wait-natural-helper-exit-for-carrier-drain'
    const outcome = await exit
    expect(outcome, stderr).toEqual({ code: 0, signal: null })
    phase = 'verify-complete-owned-tree-gone'
    await assertGone(inspector, owned)
  }
  try {
    await Promise.race([scenario(), deadline])
  } catch (error: unknown) {
    const helper = owned.find(identity => identity.pid === child.pid)
    const observedTree = helper !== undefined && inspector.isAlive(helper) ? inspector.snapshot().tree(helper.pid) : []
    throw new Error(JSON.stringify({
      mode, phase, exited, entryObserved: stdout.includes('waiting-start'), observedTree,
      launch: { command: launch.command, args: launch.args, cwd: repoRoot },
      owned: owned.map(identity => ({ ...identity, alive: inspector.isAlive(identity) })),
      stdout, stderr,
    }), { cause: error })
  } finally {
    cancelDeadline?.()
    if (!exited && child.pid !== undefined) {
      const helper = owned.find(identity => identity.pid === child.pid)
      if (helper !== undefined && inspector.isAlive(helper)) {
        // Refresh only while the captured helper still owns its PID; never adopt a recycled process tree.
        for (const member of inspector.snapshot().tree(helper.pid)) {
          if (!owned.some(identity => identity.pid === member.pid && identity.started === member.started)) owned.push(member)
        }
      }
    }
    for (const identity of owned) inspector.signalProcess(identity, 'SIGKILL')
    // ChildProcess retains the original Windows process handle even if first identity capture failed.
    if (!exited) child.kill('SIGKILL')
    await exit
    await assertGone(inspector, owned)
    const absoluteRoot = resolve(root)
    if (absoluteRoot !== root) throw new Error(`unexpected owned temporary directory: ${root}`)
    await rm(absoluteRoot, { recursive: true, force: true })
  }
}

// These new native drain checks use the existing 30s subprocess / 45s spec budgets, not extended old-test timeouts.
describe.skipIf(process.platform !== 'win32')('owned Windows native terminal cleanup', () => {
  it('releases the owned native Windows PTY carrier after forced termination', async () => {
    await runNative('terminate')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)

  it('releases the owned native Windows PTY carrier during provider teardown', async () => {
    await runNative('dispose')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
