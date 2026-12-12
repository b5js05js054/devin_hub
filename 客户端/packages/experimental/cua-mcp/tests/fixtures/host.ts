/** REAL Loader composition, native process framing, retained Node objects and MCP SDK loopback. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import ComputerUse from '@deepseek-ai/dsh-computer-use'
import FileSystem from '@deepseek-ai/dsh-fs-local'
import Llm from '@deepseek-ai/dsh-llm'
import NodeRuntime from '@deepseek-ai/dsh-ptc-runtime-node'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import SessionStore from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Questions from '@deepseek-ai/dsh-user-questions'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as WindowsProvider from '@deepseek-ai/dsh-experimental-cua-windows'
import { onTestFinished } from 'vitest'
import { loopback } from './loopback.ts'

/** Boot actual Loader services; only desktop hardware runs in a process fixture. */
export async function fixture(options: { consent?: 'allow' | 'elicit'; maxCodeBytes?: number; maxResultBytes?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cua-mcp-safety-'))
  const ctx = new Context()
  const audit = join(root, 'audit.jsonl')
  await writeFile(audit, '')
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const helper = fileURLToPath(new URL('./helper.mjs', import.meta.url))
  // Only the hardware helper executable is redirected; the managed process provider remains real.
  class HardwareSubprocess extends Subprocess {
    override spawn(spec: Parameters<Subprocess['spawn']>[0]) {
      return super.spawn(spec.argv[0] === helper ? { ...spec, argv: [process.execPath, helper, ...spec.argv.slice(1)], env: { ...spec.env, CUA_FIXTURE_LOG: audit } } : spec)
    }
  }
  const modules = { llm: Llm, sessions: SessionStore, projections: Projections, prompt: SystemPrompt, tools: Tools,
    agents: AgentRegistry, loop: AgentLoop, attachments: Attachments, computer: ComputerUse, fs: FileSystem,
    subprocess: HardwareSubprocess, sandbox: Sandbox, policy: SandboxPolicy, runtime: NodeRuntime,
    questions: Questions, directory: WorkingDirectory, cua: WindowsProvider }
  const configs: Record<string, object> = { loop: { agents: [] }, attachments: { dshHome: root }, fs: { cwd: root },
    directory: { defaultDirectory: root }, policy: { mode: 'danger-full-access', workspaceRoot: root },
    runtime: { executionMode: 'persistent-in-memory', replScoped: true },
    cua: { helperPath: helper, screenshotTarget: { width: 2048, height: 2048, maxImageBytes: 2097152 } } }
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, Object.keys(modules).flatMap(name => [`- id: '${name}'`, `  name: 'cordis:${name}'`,
    ...configs[name] === undefined ? [] : [`  config: ${JSON.stringify(configs[name])}`]]).join('\n') + '\n')
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, modules, { include: Include })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  const { createCuaMcpServer } = await import('../../src/server.ts')
  const adapter = await createCuaMcpServer(ctx, { consent: options.consent ?? 'allow', cwd: root, signal: new AbortController().signal, maxCodeBytes: options.maxCodeBytes ?? 262144, maxResultBytes: options.maxResultBytes ?? 8388608 })
  onTestFinished(() => adapter.dispose())
  const wire = await loopback(transport => adapter.server.connect(transport))
  onTestFinished(() => wire.close())
  return { ctx, adapter, client: wire.client,
    run: (code: string, signal?: AbortSignal) => wire.client.callTool({ name: 'cua_run_code', arguments: { code } }, signal === undefined ? undefined : { signal }),
    reset: () => wire.client.callTool({ name: 'cua_reset', arguments: {} }),
    audit: async () => (await readFile(audit, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as { event: string; method?: string; params?: { elementIndex?: number } }),
  }
}
