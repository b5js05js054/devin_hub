/** Tools-only MCP connection owned by one Agent and one retained program environment. */
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-fs-local'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-ptc-runtime'
import type {} from '@deepseek-ai/dsh-user-questions'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Request, ScreenshotResult } from '@deepseek-ai/dsh-cua/protocol'
import { SessionId } from '@deepseek-ai/dsh-session'
import { Server, type CallToolResult, type ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod'

/** Explicit connection policy, working directory and complete result bounds. */
export interface CuaMcpServerOptions {
  /** Explicit application-access policy for this connection. */
  consent: 'allow' | 'elicit'
  /** Absolute program working directory. */
  cwd: string
  /** Connection lifetime; abort cancels admitted work and joins owned resources. */
  signal: AbortSignal
  /** Maximum UTF-8 bytes in each submitted program. */
  maxCodeBytes: number
  /** Complete tool-result byte limit, including content wrappers and encoded images. */
  maxResultBytes: number
}

const codeArguments = z.object({ code: z.string().min(1) }).strict()
const emptyArguments = z.object({}).strict()
const tools = [
  { name: 'cua_get_api_reference', description: 'Read the Computer Use app/window API and program rules before executing code.', inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false } },
  { name: 'cua_run_code', description: 'Evaluate TypeScript with the global cua object. App and window objects remain in memory on this connection. Print observations or return JSON; do not repeat input after cancellation, denial or an uncertain outcome.', inputSchema: { type: 'object' as const, properties: { code: { type: 'string', minLength: 1 } }, required: ['code'], additionalProperties: false } },
  { name: 'cua_reset', description: 'Cancel the active and already queued programs and discard retained variables. This does not close applications or erase task grants.', inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false } },
]

function failure(message: string): CallToolResult { return { isError: true, content: [{ type: 'text', text: message }] } }

/**
 * Create one tools-only connection without requesting a model turn.
 * Reset cancels all admitted programs, including queued work, before releasing retained state.
 * @param ctx Profile services, including retained TypeScript evaluation and authorized CUA execution.
 * @param options Explicit policy, directory, cancellation and byte limits.
 * @returns An unconnected MCP server, its Agent and idempotent joined disposal.
 * @throws When the runtime cannot retain supported TypeScript objects or initialization fails.
 */
export async function createCuaMcpServer(ctx: Context, options: CuaMcpServerOptions) {
  options.signal.throwIfAborted()
  if (!isAbsolute(options.cwd)) throw new Error('CUA MCP cwd must be absolute')
  const runtime = ctx.ptcRuntime
  if (runtime.language !== 'typescript' || !runtime.retainsState
    || (runtime.programFormat !== 'repl' && runtime.programFormat !== 'scoped-repl')) {
    throw new Error('CUA MCP requires a retained TypeScript REPL or scoped REPL runtime; function-body and script formats are not supported')
  }
  const bridgeUrl = import.meta.url.endsWith('.ts')
    ? new URL('./src/bridge.ts', import.meta.resolve('@deepseek-ai/dsh-cua/package.json')).href
    : import.meta.resolve('@deepseek-ai/dsh-cua/bridge')
  const bridgePath = ctx.fs.processPathFromHostPath(fileURLToPath(bridgeUrl))
  if (bridgePath === undefined) throw new Error('CUA MCP bridge is unavailable in the program execution filesystem')
  const initialization = `var { connectCua } = await import(${JSON.stringify(pathToFileURL(bridgePath).href)}); var cua = connectCua(() => cuaTools.dispatch, text => console.log(text));\n`
  const handle = await ctx.agents.create({ sessionId: SessionId('cua-mcp-' + randomUUID()), meta: { cwd: options.cwd } })
  const agent = handle.agent
  const lifetime = new AbortController()
  const owner = {}
  const server = new Server({ name: 'dsh_cua', version: '0.2.2-rc.7' }, { capabilities: { tools: {} } })
  const programs = new Set<AbortController>()
  let tail: Promise<unknown> = Promise.resolve()
  let disposal: Promise<void> | undefined
  let stateLost = false
  const releaseLoss = ctx.on('ptc-runtime/state-lost', ({ owner: lostOwner }) => {
    // Only the captured runtime receives this connection-private owner.
    if (lostOwner === owner) stateLost = true
  })
  const releaseQuestions = agent.ctx.on('user-questions/request', async (request, next) => {
    if (request.agent !== agent || request.questions.length !== 1 || request.questions[0]!.id !== 'cua-app-access') return next()
    const question = request.questions[0]!
    const signal = AbortSignal.any([lifetime.signal, options.signal, ...request.signal === undefined ? [] : [request.signal]])
    signal.throwIfAborted()
    if (options.consent === 'allow') return { answers: [{ id: question.id, selected: ['Allow for this task'] }] }
    const capabilities = server.getClientCapabilities()
    if (capabilities?.elicitation === undefined) return { answers: [{ id: question.id, selected: ['Deny'] }] }
    const answer = await server.elicitInput({
      mode: 'form', message: question.question + (question.detail === undefined ? '' : '\n' + question.detail),
      requestedSchema: { type: 'object', properties: { allow: { type: 'boolean', title: 'Allow for this task' } }, required: ['allow'] },
    }, { signal })
    signal.throwIfAborted()
    return { answers: [{ id: question.id, selected: [answer.action === 'accept' && answer.content?.allow === true ? 'Allow for this task' : 'Deny'] }] }
  })

  function bounded(result: CallToolResult): CallToolResult {
    return Buffer.byteLength(JSON.stringify(result), 'utf8') <= options.maxResultBytes
      ? result : failure('CUA_RESULT_LIMIT: The complete result exceeds the configured byte limit. Output was not returned; actions may already have taken effect. Observe before further input.')
  }
  async function run(code: string, request: ServerContext, controller: AbortController): Promise<CallToolResult> {
    const signal = AbortSignal.any([controller.signal, lifetime.signal, options.signal, request.mcpReq.signal])
    const images: CallToolResult['content'] = []
    const pending = new Set<Promise<unknown>>()
    let dispatchTail: Promise<unknown> = Promise.resolve()
    let outputBytes = 0
    const dispatch = (args: unknown) => {
      const operation = Request.parse(args)
      const work = dispatchTail.then(async () => {
        signal.throwIfAborted()
        const result = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({ agent, signal,
          callId: ToolCallId('cua-mcp-' + randomUUID()), name: 'cua', arguments: operation }))
        if (result.isError) throw new Error(result.error.message)
        if (operation.method === 'screenshot') {
          const image = ScreenshotResult.parse(result.value)
          const content = { type: 'image' as const, data: image.data, mimeType: image.mimeType }
          outputBytes += Buffer.byteLength(JSON.stringify(content), 'utf8')
          if (outputBytes > options.maxResultBytes) { controller.abort(); throw new Error('CUA_RESULT_LIMIT: Screenshot output exceeds the configured byte limit; observe before further input') }
          images.push(content)
        }
        return result.value
      })
      dispatchTail = work.then(() => {}, () => {})
      pending.add(work)
      void work.then(() => { pending.delete(work) }, () => { pending.delete(work) })
      return work
    }
    try {
      signal.throwIfAborted()
      const notice = stateLost ? 'Retained variables were lost. Recreate missing objects and observe completed actions before further input.\n' : ''
      stateLost = false
      const result = await runtime.run(runtime.resolve({ cwd: options.cwd, stateOwner: owner, program: initialization + code, signal,
        bindings: [{ global: 'cuaTools', functions: { dispatch } }],
      }))
      controller.abort()
      await Promise.allSettled(pending)
      const text = notice + result.logs.join('\n')
        + (result.value === undefined ? '' : '\n' + JSON.stringify(result.value))
        + (result.error === undefined ? '' : `\nCUA_CODE_${result.error.kind}: ${result.error.message}. Input may have partially taken effect; observe before further input.`)
        + (result.outputTruncated ? '\nCaptured output was truncated.' : '')
      return bounded({ isError: result.error !== undefined, content: [...text ? [{ type: 'text' as const, text }] : [], ...images] })
    } finally {
      controller.abort()
      await Promise.allSettled(pending)
    }
  }
  server.setRequestHandler('tools/list', () => ({ tools }))
  server.setRequestHandler('tools/call', async (call, request): Promise<CallToolResult> => {
    const params = call.params
    try {
      lifetime.signal.throwIfAborted(); options.signal.throwIfAborted()
      if (params.name === 'cua_get_api_reference') {
        emptyArguments.parse(params.arguments ?? {})
        return bounded({ content: [{ type: 'text', text: `Computer Use API:\ncua.getCapabilities(options?), cua.listApps(options?), cua.findApps(query, options?), cua.getState(options?), cua.getApp(selector)\nApp: pid, appHandle, activate(), show(), getWindows(options?), getWindow(windowId), typeText(text), paste(text, options?), pressKey(chord)\nApp/Window: getAXState(options?), getScreenshot(options?), getAXStateAndScreenshot(options?), hover(elementIndex | [x,y], options?), click(elementIndex | [x,y], options?), setValue(index,value), selectText(index,text,options?), performSecondaryAction(index,action), scroll(options), drag([x,y],[x,y],options?)\nObservation options: emit:false suppresses automatic text; getScreenshot returns bytes, mimeType, pixelWidth, pixelHeight, windowId. Screenshots are delivered once even when emit:false. Read AX state before element indices; absolute coordinates need a fresh screenshot; relative:true uses integer thousandths. Actions report dispatched:true, verified:false. Fresh state verifies effects. App access is connection-owned. Never repeat input or change routes after denial, cancellation or an unknown outcome.\n${runtime.executionInstructions}` }] })
      }
      if (params.name === 'cua_reset') {
        emptyArguments.parse(params.arguments ?? {})
        for (const program of programs) program.abort()
        const reset = tail.then(async () => { await runtime.release(owner); stateLost = false; return { content: [{ type: 'text' as const, text: 'Retained variables cleared. Applications and task grants are unchanged.' }] } })
        tail = reset.then(() => {}, () => {})
        return await reset
      }
      if (params.name !== 'cua_run_code') return failure('UNKNOWN_TOOL: Use cua_get_api_reference, cua_run_code or cua_reset')
      const { code } = codeArguments.parse(params.arguments)
      if (Buffer.byteLength(code, 'utf8') > options.maxCodeBytes) return failure('CUA_CODE_LIMIT: Program exceeds the configured byte limit; nothing was executed')
      const controller = new AbortController()
      programs.add(controller)
      const operation = tail.then(() => run(code, request, controller)).finally(() => { programs.delete(controller) })
      tail = operation.then(() => {}, () => {})
      return await operation
    } catch (error) { return bounded(failure(error instanceof Error ? error.message : String(error))) }
  })
  function dispose(): Promise<void> {
    return disposal ??= Promise.resolve().then(async () => {
      lifetime.abort()
      for (const program of programs) program.abort()
      options.signal.removeEventListener('abort', onAbort)
      await tail
      releaseQuestions(); releaseLoss()
      const results = await Promise.allSettled([server.close(), runtime.release(owner), handle.dispose()])
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason)
      if (errors.length > 0) throw new AggregateError(errors, 'CUA MCP connection cleanup failed')
    })
  }
  function onAbort(): void { void dispose().catch((error: unknown) => { ctx.logger.warn(`CUA MCP cleanup failed: ${String(error)}`) }) }
  server.onclose = onAbort
  options.signal.addEventListener('abort', onAbort, { once: true })
  if (options.signal.aborted) await dispose()
  return { server, agent, dispose }
}
