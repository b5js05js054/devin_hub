// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SessionInputShell } from '../src/client/input/facade.ts'
import { $nodesOfType, KEY_BACKSPACE_COMMAND, UNDO_COMMAND, REDO_COMMAND } from 'lexical'
import { QuoteNode } from '../src/client/input/editor/QuoteNode.tsx'
import { parseStoredDraft } from '../src/client/draft.ts'
import type { DraftAttachmentId } from '../src/client/contract/input.ts'
import { render, fireEvent, waitFor } from '@testing-library/react'

it('retains an appended quote as one semantic atom without replacing draft text or attachments', () => {
  const ctx = new Context()
  const shell = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.setDraft('My draft')
  const attachment = 'quote-attachment' as DraftAttachmentId
  shell.addAttachments([attachment])
  expect(shell.appendQuote('first\nsecond')).toBe(true)
  expect(shell.draftSnapshot).toMatchObject({
    references: [], quotes: [{ text: 'first\nsecond' }],
  })
  expect(shell.snapshot.draft).toContain('My draft')
  expect(shell.snapshot.attachmentIds).toEqual([attachment])
})

it('restores quotes, summaries and attachments after optimistic send rejection without encoding the summary', async () => {
  const ctx = new Context()
  const sink = vi.fn(async () => ({ kind: 'error' as const, text: 'retry' }))
  const shell = new SessionInputShell({ actx: ctx, defaultSink: sink,
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.setDraft('My draft ')
  const attachment = 'rejected-quote-attachment' as DraftAttachmentId
  shell.addAttachments([attachment])
  const summary = { label: 'file.ts L2', title: 'src/file.ts', detail: 'L2', body: 'Review this line' }
  expect(typeof shell.actions.insertQuote).toBe('function')
  expect(shell.actions.insertQuote('first\nsecond', summary)).toBe(true)
  const draft = shell.draftSnapshot
  expect(parseStoredDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft)
  const restored = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { restored.dispose() })
  restored.setDraft(draft)
  expect(restored.draftSnapshot).toEqual(draft)
  expect(restored.editor.getEditorState().read(() => $nodesOfType(QuoteNode).map(node => node.getQuoteText())))
    .toEqual(['first\nsecond'])
  shell.submit()
  expect(sink).toHaveBeenCalledWith('My draft\n\n> first\n> second', [attachment], 'queue', expect.any(AbortSignal))
  await vi.waitFor(() => {
    expect(shell.draftSnapshot).toEqual(draft)
    expect(shell.snapshot.attachmentIds).toEqual([attachment])
  })
})

it('removes complete quote atoms with Backspace and preserves undo and redo', async () => {
  const ctx = new Context()
  const shell = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.appendQuote('first')
  expect(shell.editor.dispatchCommand(KEY_BACKSPACE_COMMAND, new KeyboardEvent('keydown', { key: 'Backspace' }))).toBe(true)
  await vi.waitFor(() => { expect(shell.snapshot.draft).toBe('') })
  shell.editor.dispatchCommand(UNDO_COMMAND, undefined)
  await vi.waitFor(() => { expect(shell.draftSnapshot.quotes).toHaveLength(1) })
  shell.editor.dispatchCommand(REDO_COMMAND, undefined)
  await vi.waitFor(() => { expect(shell.snapshot.draft).toBe('') })
})

it('renders a literal summary and full-text preview with an accessible whole-quote removal action', async () => {
  const ctx = new Context()
  const shell = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    quoteRemoveLabel: () => 'Remove quote' })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.appendQuote('@literal.ts /review')
  const node = shell.editor.getEditorState().read(() => $nodesOfType(QuoteNode)[0]!)
  const view = render(node.decorate(shell.editor))
  onTestFinished(() => view.unmount())
  const remove = view.getByRole('button', { name: 'Remove quote' })
  expect(view.container.querySelector('[data-quote-preview-text]')?.textContent).toBe('@literal.ts /review')
  fireEvent.pointerEnter(view.container.querySelector('[data-quote-preview]')!)
  await waitFor(() => { expect(document.querySelector('[data-quote-popover]')?.textContent).toBe('@literal.ts /review') })
  expect(view.queryByRole('link')).toBeNull()
  fireEvent.click(remove)
  await vi.waitFor(() => { expect(shell.draftSnapshot.quotes).toBeUndefined() })
})

it('appends an explicitly requested initialization after rich draft content and retains attachments', () => {
  const ctx = new Context()
  const shell = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.setDraft('My draft')
  const attachment = 'initialized-quote-attachment' as DraftAttachmentId
  shell.addAttachments([attachment])
  shell.appendQuote('excerpt')
  const before = shell.draftSnapshot
  expect(shell.requestDraftInitialization({ prompt: 'Creator request', whenDraftExists: 'append' })).toBe('applied')
  expect(shell.snapshot.draft).toBe(before.text + '\n\nCreator request')
  expect(shell.draftSnapshot.quotes).toEqual(before.quotes)
  expect(shell.snapshot.attachmentIds).toEqual([attachment])
})

it('publishes a changed quote summary even when its text and position are unchanged', () => {
  const ctx = new Context()
  const shell = new SessionInputShell({ actx: ctx, defaultSink: async () => ({ kind: 'success' }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' } })
  onTestFinished(() => { shell.dispose(); return ctx.fiber.dispose() })
  shell.appendQuote('excerpt')
  const plain = shell.draftSnapshot
  const revision = shell.snapshot.draftRev
  const summary = { label: 'line 2', title: 'file.ts', body: 'new comment' }
  shell.setDraft({ ...plain, quotes: plain.quotes!.map(quote => ({ ...quote, summary })) })
  expect(shell.snapshot.draftRev).toBeGreaterThan(revision)
  expect(shell.draftSnapshot.quotes?.[0]?.summary).toEqual(summary)
})

it('rejects forged quote ranges at the browser-storage parser', () => {
  expect(parseStoredDraft({ text: '> text', references: [], quotes: [{ offset: 1, length: 6, text: 'text' }] })).toBeUndefined()
})
