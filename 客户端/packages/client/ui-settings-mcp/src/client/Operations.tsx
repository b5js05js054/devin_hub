/** A reviewed template is submitted only by the separate Add action. */
import { useEffect, useRef, useState } from 'react'
import type { McpPreview, McpPrompt, McpQuestion } from '@deepseek-ai/dsh-mcp-client/types'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { Copy } from './locales.ts'

type Translate = (key: Copy) => string
export interface TemplateActions {
  list(generation: number, signal: AbortSignal): Promise<McpPrompt[]>
  preview(generation: number, name: string, args: Record<string, string>, signal: AbortSignal): Promise<McpPreview>
  add(generation: number, id: string, session: SessionId, signal: AbortSignal): Promise<void>
}

/** Own one cancellable operation scoped to the controls that launched it. */
export function useAction() {
  const current = useRef<AbortController>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => () => current.current?.abort(), [])
  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setBusy(true); setFailed(false)
    try { await work(controller.signal) } catch { if (!controller.signal.aborted) setFailed(true) }
    finally { if (!controller.signal.aborted) setBusy(false); current.current = undefined }
  }
  return { busy, failed, run }
}

/** Render string arguments and the two distinct template review and admission operations. */
export function Templates({ generation, list, preview, add, t, sessions }: TemplateActions & { generation: number; revision: number; t: Translate; sessions: { id: SessionId; title: string }[] }) {
  const [rows, setRows] = useState<McpPrompt[]>()
  const [name, setName] = useState(''), [args, setArgs] = useState<Record<string, string>>({})
  const [destination, setDestination] = useState(''), [review, setReview] = useState<McpPreview>()
  const [added, setAdded] = useState(false), action = useAction()
  const selected = rows?.find(row => row.name === name)
  const target = sessions.find(row => row.id === destination)
  return <section><h3>{t('templates')}</h3>
    <button disabled={action.busy} onClick={() => { void action.run(async signal => {
      const rows = await list(generation, signal); if (signal.aborted) return
      setRows(rows); setName(''); setArgs({}); setReview(undefined); setAdded(false)
    }) }}>{t('listTemplates')}</button>
    {rows?.length === 0 && <p>{t('noItems')}</p>}
    {!!rows?.length && <label>{t('template')}<select disabled={action.busy} value={name} onChange={e => { setName(e.target.value); setArgs({}); setReview(undefined); setAdded(false) }}>
      <option value="">{t('choose')}</option>{rows.map(row => <option key={row.name}>{row.name}</option>)}</select></label>}
    {selected && <><p>{selected.description}</p>{selected.arguments.map(arg => <label key={arg.name}>{arg.name}
      <input disabled={action.busy} required={arg.required} value={args[arg.name] ?? ''} onChange={e => { setArgs({ ...args, [arg.name]: e.target.value }); setReview(undefined); setAdded(false) }} />
      {arg.description && <small>{arg.description}</small>}</label>)}
      <button disabled={action.busy || selected.arguments.some(arg => arg.required && !args[arg.name]?.trim())} onClick={() => {
        setReview(undefined); setAdded(false); void action.run(async signal => { const value = await preview(generation, name, args, signal); if (!signal.aborted) setReview(value) })
      }}>{t('preview')}</button></>}
    {review && <><p>{t('untrusted')}</p><pre>{review.text}</pre><label>{t('destination')}<select value={destination} onChange={e => setDestination(e.target.value)} disabled={action.busy}>
      <option value="">{t('choose')}</option>{sessions.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
      <button disabled={action.busy || !target} onClick={() => { if (target) void action.run(async signal => {
        setReview(undefined); await add(generation, review.id, target.id, signal); if (!signal.aborted) setAdded(true)
      }) }}>{t('add')}</button></>}
    {added && <p role="status">{t('added')}</p>}{action.failed && <p role="alert">{t('error')}</p>}
  </section>
}

/** Render one server-originated form and its explicit disposition. */
export function Question({ question, answer, t }: { question: McpQuestion; answer(action: 'accept' | 'cancel' | 'decline', values: Record<string, string>): Promise<void>; t: Translate }) {
  const [values, setValues] = useState<Record<string, string>>({}), action = useAction()
  return <section><h3>{t('form')}</h3><p>{question.message}</p><small>{t('warning')}</small>
    {question.fields.map(field => <label key={field.name}>{field.name}
      {field.type === 'boolean' || field.choices ? <select value={values[field.name] ?? ''} onChange={e => setValues({ ...values, [field.name]: e.target.value })}>
        <option value="">{t('choose')}</option>{field.choices ? field.choices.map(choice => <option key={choice}>{choice}</option>) : <><option value="true">{t('yes')}</option><option value="false">{t('no')}</option></>}
      </select> : <input value={values[field.name] ?? ''} onChange={e => setValues({ ...values, [field.name]: e.target.value })} />}</label>)}
    {(['accept','decline','cancel'] as const).map(decision => <button key={decision} disabled={action.busy || (decision === 'accept' && question.fields.some(field => field.required && values[field.name] === undefined))}
      onClick={() => { void action.run(async () => answer(decision, values)) }}>{t(decision)}</button>)}
    {action.failed && <p role="alert">{t('error')}</p>}</section>
}
