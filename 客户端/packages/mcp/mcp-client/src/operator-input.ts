/** User answers and root declarations for one connection generation. */
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Client, ElicitRequestFormParams, ElicitResult } from '@modelcontextprotocol/client'
import type { McpField, McpQuestion } from './types.ts'

function formFields(schema: ElicitRequestFormParams['requestedSchema']): McpField[] | undefined {
  if (Buffer.byteLength(JSON.stringify(schema)) > 8192 || Object.keys(schema.properties).length > 16) return undefined
  const fields: McpField[] = []
  for (const [name, definition] of Object.entries(schema.properties)) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name) || /password|passphrase|token|secret|credential|private.?key|api.?key|otp|pin.?code/i.test(name)
      || ['constructor','prototype'].includes(name)) return undefined
    const field = { name, required: schema.required?.includes(name) === true }
    switch (definition.type) {
      case 'boolean': fields.push({ ...field, type: 'boolean' }); break
      case 'number': case 'integer': fields.push({ ...field, type: definition.type, ...(definition.minimum !== undefined && { min: definition.minimum }), ...(definition.maximum !== undefined && { max: definition.maximum }) }); break
      case 'string': {
        if ('format' in definition || 'oneOf' in definition) return undefined
        fields.push({ ...field, type: 'string', ...('enum' in definition ? { choices: definition.enum } : {}),
          ...('minLength' in definition && definition.minLength !== undefined ? { min: definition.minLength } : {}), ...('maxLength' in definition && definition.maxLength !== undefined ? { max: definition.maxLength } : {}) })
        break
      }
      default: return undefined
    }
  }
  return fields
}

function decode(field: McpField, raw: string): string | boolean | number {
  if (raw.length > 2048) throw new Error('invalid-answer')
  if (field.type === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error('invalid-answer')
    return raw === 'true'
  }
  if (field.type === 'string') {
    const length = Array.from(raw).length
    if ((field.min !== undefined && length < field.min) || (field.max !== undefined && length > field.max)
      || (field.choices && !field.choices.includes(raw))) throw new Error('invalid-answer')
    return raw
  }
  const value = Number(raw)
  if (!raw.trim() || !Number.isFinite(value) || (field.type === 'integer' && !Number.isSafeInteger(value))
    || (field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max)) throw new Error('invalid-answer')
  return value
}

/** An SDK input handler with one pending, explicitly answered question. */
export class OperatorInput {
  /** The single URI declared to this generation. */
  root: string | undefined
  private pending: { question: McpQuestion; resolve(value: ElicitResult): void } | undefined
  /** The current question while its request is pending. */
  get question() { return this.pending?.question }
  constructor(private readonly client: Client, private readonly lifetime: AbortSignal) {
    client.setRequestHandler('roots/list', () => ({ roots: this.root ? [{ uri: this.root }] : [] }))
    client.setRequestHandler('elicitation/create', async ({ params }, ctx) => {
      if (params.mode === 'url' || this.pending || Buffer.byteLength(params.message) > 2048) return { action: 'decline' }
      const fields = formFields(params.requestedSchema)
      if (!fields) return { action: 'decline' }
      const signal = AbortSignal.any([lifetime, ctx.mcpReq.signal, AbortSignal.timeout(60_000)])
      if (signal.aborted) return { action: 'cancel' }
      const answer = Promise.withResolvers<ElicitResult>()
      const question = { id: randomUUID(), message: params.message, fields }
      this.pending = { question, resolve: answer.resolve }
      const abort = () => answer.resolve({ action: 'cancel' })
      signal.addEventListener('abort', abort, { once: true })
      try { return await answer.promise } finally {
        signal.removeEventListener('abort', abort)
        if (this.pending?.question === question) this.pending = undefined
      }
    })
  }

  /** Set the workspace root returned to this server.
   * @param path Absolute path resolved by the Host, or null to clear it.
   */
  async setRoot(path: string | null): Promise<void> {
    this.lifetime.throwIfAborted()
    if (path && !isAbsolute(path)) throw new Error('invalid-root')
    this.root = path ? pathToFileURL(path).href : undefined
    if (this.client.getProtocolEra() === 'legacy') await this.client.sendRootsListChanged()
  }

  /** Resolve the currently pending form.
   * @param id Question id displayed to the user.
   * @param action Explicit operator decision.
   * @param values Entered fields for an accepted form.
   */
  answer(id: string, action: 'accept' | 'decline' | 'cancel', values: Record<string, string>): void {
    const pending = this.pending
    if (!pending || pending.question.id !== id || this.lifetime.aborted) throw new Error('stale-question')
    const fields = pending.question.fields
    if (action === 'accept') {
      if (Object.keys(values).some(key => !fields.some(field => field.name === key))) throw new Error('invalid-answer')
      const entries = fields.flatMap((field): [string, string | boolean | number][] => {
        const raw = Object.hasOwn(values, field.name) ? values[field.name] : undefined
        if (raw === undefined) { if (field.required) throw new Error('invalid-answer'); return [] }
        return [[field.name, decode(field, raw)]]
      })
      pending.resolve({ action, content: Object.fromEntries(entries) })
    } else pending.resolve({ action })
    this.pending = undefined
  }
}
