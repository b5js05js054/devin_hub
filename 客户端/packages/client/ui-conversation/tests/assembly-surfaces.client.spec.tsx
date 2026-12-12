// @vitest-environment jsdom
/** Conversation assembly acceptance independent of Tool presentation. */
import './control-row-dom.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ISession } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import {
  RemoteError, SlotTestRuntime, usePinnedBrowserLanguages, stubConfigForm,
} from '@deepseek-ai/dsh-client-test-runtime'
import { InputHub } from '../src/client/input/hub.ts'
import { apply, inject, type EmptyWorkspaceOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

// jsdom implements no Range geometry (Lexical's scroll-into-view measures the
// caret with one once the surface is genuinely contenteditable).
Range.prototype.getBoundingClientRect = () => ({
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}),
})


usePinnedBrowserLanguages('zh-CN')


const SID = 's1' as SessionId

/** jsdom has no ResizeObserver; the composer seat publishes its height through one. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

type AppRootProps = PropsRenderSlots<'main'>
function AppRoot({ renderSlot }: AppRootProps) {
  return <>{renderSlot('main', {}, { entryKey: 'conversation' })}</>
}

const LAYOUT_CHILDREN = {
  'main': { kind: 'keyed', scope: 'root' },
} as const

function provideWorkspaceNavigation(runtime: SlotTestRuntime): (id: SessionId) => void {
  let mainReference: ReturnType<typeof runtime.sessions.retain> | undefined
  const openSession = (id: SessionId): void => {
    const next = runtime.sessions.retain(id, { source: 'mainView', facets: { conversation: true } })
    mainReference?.release()
    mainReference = next
  }
  runtime.ctx.provide('uiWorkspace', {
    openWorkspace: vi.fn(async (_workspaceId: WorkspaceId, beforeOpen: (id: SessionId) => void) => {
      beforeOpen(SID)
      openSession(SID)
    }),
    openSession,
  } as never)
  return openSession
}

function WorkspaceProbe({ open }: EmptyWorkspaceOwnerProps) {
  const [count, setCount] = useState(0)
  return (
    <button data-testid="workspace-probe" onClick={() => { setCount(value => value + 1) }}>
      {String(open)}:{count}
    </button>
  )
}

async function bench(opts?: { blank?: boolean }) {
  const runtime = await SlotTestRuntime.create()
  const openSession = provideWorkspaceNavigation(runtime)
  runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const prompt = vi.fn<ISession['prompt']>(async () => ({ ok: true, value: { accepted: true } }))
  await runtime.sessions.add({
    id: SID,
    summary: { title: 'S', displayTitle: 'S', cwd: '/proj' },
    ...(opts?.blank === true ? { snapshot: { blank: true } } : {}),
    session: { loadOlder: vi.fn<ISession['loadOlder']>(), prompt },
  })
  openSession(SID)
  await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
  await runtime.mount({ inject: [...inject], apply })
  return { runtime, openSession, prompt }
}

describe('session information panel', () => {
  it('renders the single registered panel beside the resident composer and allows its owner to close it', async () => {
    const { runtime } = await bench()
    onTestFinished(() => runtime.dispose())
    const panel = runtime.slots.spec('conversation.session.panel')
    expect(panel).toEqual({ kind: 'single', scope: 'session' })
    runtime.slots.register({ name: 'conversation.session.panel' }, function Panel({ sessionId }) {
      const [open, setOpen] = useState(true)
      return open ? (
        <aside aria-label="Session information" data-session-id={sessionId}>
          <button type="button" onClick={() => { setOpen(false) }}>Close session information</button>
        </aside>
      ) : null
    })
    const view = runtime.renderRoot()
    const editor = view.getByRole('textbox')
    expect(await view.findByRole('complementary', { name: 'Session information' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Close session information' }))
    expect(view.queryByRole('complementary', { name: 'Session information' })).toBeNull()
    expect(view.getByRole('textbox')).toBe(editor)
  })
})

function previewTransfer(): DataTransfer {
  const data = new Map<string, string>()
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  const items: DataTransferItem[] = []
  return {
    files: fileInput.files!,
    items: {
      length: 0, add: () => null, remove: () => {}, clear: () => { data.clear() },
      [Symbol.iterator]: () => items.values(),
    },
    get types() { return [...data.keys()] },
    clearData: (type) => { if (type === undefined) data.clear(); else data.delete(type) },
    getData: type => data.get(type) ?? '',
    setData: (type, value) => { data.set(type, value) },
    setDragImage: () => {},
    dropEffect: 'none',
    effectAllowed: 'none',
  }
}

const PREVIEW_LIMITS = {
  mediaTypes: ['image/png'] as const,
  maxImageBytes: 64,
  maxImagesPerMessage: 1,
  maxMessageImageBytes: 64,
  maxImagePixels: 16,
  maxImageDimension: 4,
}

async function previewBench() {
  const { runtime, openSession, prompt } = await bench()
  onTestFinished(() => runtime.dispose())
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() { return 'blob:https://preview.invalid/draft' }
    static override revokeObjectURL() {}
  })
  await runtime.sessions.setProjection(SID, 'imageLimits', PREVIEW_LIMITS)
  const view = runtime.renderRoot()
  const input = runtime.ctx.conversation.input.for(runtime.sessions.scope(SID)!)
  const transfer = previewTransfer()
  const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'raw.png', { type: 'image/png' })
  const source = new AbortController()
  const original = Promise.withResolvers<{ file: File; width: number; height: number } | undefined>()
  const read = vi.fn(() => original.promise)
  const start = (id = SID) => runtime.ctx.conversation.input.beginPreviewImageDrag(id, transfer, { signal: source.signal, read })
  const drop = (dataTransfer = transfer) => fireEvent.drop(view.getByRole('textbox'), { dataTransfer })
  return { runtime, view, openSession, input, prompt, transfer, file, source, original, start, drop, read }
}

describe('preview image drop into the main Composer', () => {
  it('adds the authorized original through a token-only drop while preserving the existing draft', async () => {
    const b = await previewBench()
    act(() => { b.input.setDraft('Keep this draft') })
    b.transfer.setData('text/plain', 'private/workspace/raw.png')
    const gesture = b.start()
    expect(gesture).toBeDefined()
    expect(b.transfer.types).toHaveLength(1)
    expect(b.transfer.getData('text/plain')).toBe('')
    expect(b.read).not.toHaveBeenCalled()
    expect(b.transfer.files.length).toBe(0)
    b.drop()
    gesture?.end()
    await act(async () => { b.original.resolve({ file: b.file, width: 2, height: 2 }) })

    expect(b.input.state.getSnapshot()).toMatchObject({ draft: 'Keep this draft', attachmentIds: [expect.any(String)] })
    expect(b.prompt).not.toHaveBeenCalled()
    b.drop()
    expect(b.read).toHaveBeenCalledTimes(1)
  })

  it.each([
    { reason: 'unsupported media type', type: 'image/svg+xml', width: 2, height: 2, bytes: 8 },
    { reason: 'a raster excluded by the Host', type: 'image/gif', width: 2, height: 2, bytes: 8 },
    { reason: 'pixels over the configured limit', type: 'image/png', width: 5, height: 5, bytes: 8 },
    { reason: 'one side over the configured limit', type: 'image/png', width: 5, height: 1, bytes: 8 },
    { reason: 'bytes over the configured limit', type: 'image/png', width: 2, height: 2, bytes: 65 },
  ])('refuses $reason after the authorized read', async ({ type, width, height, bytes }) => {
    const b = await previewBench()
    b.start()
    b.drop()
    const file = new File([new Uint8Array(bytes)], 'raw.png', { type })
    await act(async () => { b.original.resolve({ file, width, height }) })
    expect(b.read).toHaveBeenCalledTimes(1)
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it('ignores a forged marker and a drop outside the bound composer card', async () => {
    const b = await previewBench()
    b.start()
    fireEvent.drop(document.body, { dataTransfer: b.transfer })
    const forged = previewTransfer()
    forged.setData(b.transfer.types[0]!, 'dsh-resource://file/session/s1/private.png')
    b.drop(forged)
    expect(b.read).not.toHaveBeenCalled()
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it('rejects an expired token even while its scheduled cleanup is delayed', async () => {
    const b = await previewBench()
    const time = vi.spyOn(performance, 'now')
    onTestFinished(() => { time.mockRestore() })
    time.mockReturnValue(1)
    b.start()
    time.mockReturnValue(30_002)
    b.drop()
    expect(b.read).not.toHaveBeenCalled()
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it.each(['gesture ended', 'tab closed'] as const)('ignores an unused token after the %s', async (retirement) => {
    const b = await previewBench()
    const gesture = b.start()
    if (retirement === 'gesture ended') gesture?.end()
    else b.source.abort()
    b.drop()
    expect(b.read).not.toHaveBeenCalled()
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it('refuses a different Session and discards the offer on rebinding the original Session', async () => {
    const b = await previewBench()
    const other = await b.runtime.sessions.add({ id: 'other-session' })
    const previous = b.runtime.sessions.binding(SID)
    expect(b.start(other)).toBeUndefined()
    expect(b.start()).toBeDefined()
    act(() => { b.openSession(other) })
    await b.runtime.flush()
    b.drop()
    act(() => { b.openSession(SID) })
    await b.runtime.flush()
    expect(b.runtime.sessions.binding(SID)).not.toBe(previous)
    b.drop()
    expect(b.read).not.toHaveBeenCalled()
    expect(b.runtime.ctx.conversation.input.for(b.runtime.sessions.scope(SID)!).state.getSnapshot().attachmentIds).toEqual([])
  })

  it('checks live prompt permission before the read and again before adding the image', async () => {
    const b = await previewBench()
    const access = b.runtime.ctx.get('remoteAccess')!
    const permission = createSnapshotStore(false)
    const source = vi.spyOn(access, 'source').mockReturnValue(permission)
    onTestFinished(() => { source.mockRestore() })
    expect(b.start()).toBeUndefined()
    permission.set(true)
    expect(b.start()).toBeDefined()
    permission.set(false)
    b.drop()
    expect(b.read).not.toHaveBeenCalled()
    permission.set(true)
    expect(b.start()).toBeDefined()
    b.drop()
    permission.set(false)
    await act(async () => { b.original.resolve({ file: b.file, width: 2, height: 2 }) })
    expect(b.read).toHaveBeenCalledTimes(1)
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it('reports a refused original reread in the Composer without adding an attachment', async () => {
    const b = await previewBench()
    b.start()
    b.drop()
    await act(async () => { b.original.resolve(undefined) })
    expect(b.view.getByRole('alert').textContent).toContain('无法添加原图')
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
  })

  it('discards a pending reread when the current Session changes', async () => {
    const b = await previewBench()
    const other = await b.runtime.sessions.add({ id: 'other-session' })
    b.start()
    b.drop()
    act(() => { b.openSession(other) })
    await b.runtime.flush()
    await act(async () => { b.original.resolve({ file: b.file, width: 2, height: 2 }) })

    expect(b.read).toHaveBeenCalledTimes(1)
    expect(b.input.state.getSnapshot().attachmentIds).toEqual([])
    expect(b.runtime.ctx.conversation.input.for(b.runtime.sessions.scope(other)!).state.getSnapshot().attachmentIds).toEqual([])
  })
})

describe('resident composer', () => {
  it('continues a projected generation failure through exactly one empty prompt', async () => {
    const { runtime, prompt } = await bench()
    onTestFinished(() => runtime.dispose())
    const view = runtime.renderRoot()
    expect(view.queryByRole('button', { name: '继续生成' })).toBeNull()
    await runtime.sessions.setProjection(SID, 'conversationContinuation', SessionSeq(14))

    const button = view.getByRole('button', { name: '继续生成' })
    fireEvent.keyDown(view.getByRole('textbox'), { key: 'Enter' })
    expect(prompt).not.toHaveBeenCalled()

    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => {
      expect(prompt).toHaveBeenCalledExactlyOnceWith([], 'queue', undefined, undefined, SessionSeq(14))
      expect(view.queryByRole('button', { name: '继续生成' })).toBeNull()
    })
    await runtime.sessions.setProjection(SID, 'conversationContinuation', SessionSeq(24))
    expect(view.getByRole('button', { name: '继续生成' })).toBeTruthy()
  })

  it('sends existing draft text normally when a failure is eligible for continuation', async () => {
    const { runtime, prompt } = await bench()
    onTestFinished(() => runtime.dispose())
    const view = runtime.renderRoot()
    await runtime.sessions.setProjection(SID, 'conversationContinuation', SessionSeq(14))
    const input = runtime.ctx.conversation.input.for(runtime.sessions.scope(SID)!)
    act(() => { input.setDraft('Follow-up question') })

    expect(view.queryByRole('button', { name: '继续生成' })).toBeNull()
    fireEvent.click(view.getByRole('button', { name: '发送消息' }))
    await waitFor(() => {
      expect(prompt).toHaveBeenCalledExactlyOnceWith(
        [{ type: 'text', text: 'Follow-up question' }], 'queue', expect.any(AbortSignal), expect.any(String),
      )
    })
  })

  it('recalls each Session’s own sent text and keeps an edited draft across navigation', async () => {
    const { runtime, openSession } = await bench()
    onTestFinished(() => runtime.dispose())
    const other = await runtime.sessions.add({ id: 's2' })
    for (const [id, text] of [[SID, '第一场对话'], [other, '第二场对话']] as const) {
      await runtime.sessions.appendEvent(id, { type: 'event', event: {
        type: 'user/message', seq: SessionSeq(0), time: 0, surfaceOp: 'append',
        data: createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }),
      } })
    }
    const view = runtime.renderRoot()
    const recall = async (text: string): Promise<void> => {
      const editor = view.getByRole('textbox')
      editor.focus()
      window.getSelection()?.collapse(editor.firstElementChild ?? editor, 0)
      expect(fireEvent.keyDown(editor, { key: 'ArrowUp' })).toBe(false)
      await waitFor(() => { expect(editor.textContent).toBe(text) })
      expect(document.activeElement).toBe(editor)
    }
    await recall('第一场对话')
    act(() => { runtime.ctx.conversation.input.for(runtime.sessions.scope(SID)!).setDraft('未发送的修改') })
    act(() => { openSession(other) })
    await runtime.flush()
    expect(view.getByRole('textbox').textContent).toBe('')
    await recall('第二场对话')
    act(() => { openSession(SID) })
    await runtime.flush()
    expect(view.getByRole('textbox').textContent).toBe('未发送的修改')
  })

  it('renders the locked view state while no session exists at all', async () => {
    const runtime = await SlotTestRuntime.create()
    provideWorkspaceNavigation(runtime)
    runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
    await runtime.mount({ inject: [...inject], apply })
    runtime.slots.register({ name: 'conversation.hero.workspace' }, WorkspaceProbe)
    const view = runtime.renderRoot()
    const textarea = view.container.querySelector<HTMLDivElement>('[data-composer-input]')
    expect(textarea).not.toBeNull()
    expect(textarea!.getAttribute('aria-disabled')).not.toBe('true')
    expect(textarea!.getAttribute('contenteditable')).not.toBe('true')
    expect(textarea!.getAttribute('aria-haspopup')).toBe('menu')
    expect(view.getByTestId('workspace-probe').textContent).toBe('false:0')
    fireEvent.click(textarea!)
    expect(view.getByTestId('workspace-probe').textContent).toBe('true:0')
    expect(textarea!.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(view.getByRole('button', { name: '选择工作区' }))
    fireEvent.keyDown(textarea!, { key: 'Enter' })
    expect(view.getByTestId('workspace-probe').textContent).toBe('true:0')
    expect(view.getByRole('button', { name: '选择工作区' })).toBeTruthy()
    await runtime.dispose()
  })

  it('keeps the complete Hero tree mounted when the first Workspace session appears', async () => {
    const runtime = await SlotTestRuntime.create()
    const openSession = provideWorkspaceNavigation(runtime)
    runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    await runtime.workspaces.update((draft) => {
      draft.items = [{ workspaceId: 'w1', title: 'Proj', path: '/proj', sessionIds: [SID] }] as never
    })
    await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
    await runtime.mount({ inject: [...inject], apply })
    runtime.slots.register({ name: 'conversation.hero.workspace' }, WorkspaceProbe)
    const view = runtime.renderRoot()

    const root = view.container.querySelector('[data-phase="hero"]')!
    const scrollBody = view.container.querySelector('[data-conversation-scroll]')!
    const composerSeat = view.container.querySelector('[data-composer-seat]')!
    const textarea = view.container.querySelector<HTMLDivElement>('[data-composer-input]')!
    const workspaceChip = view.getByRole('button', { name: '选择工作区' })
    const workspaceProbe = view.getByTestId('workspace-probe')
    expect(textarea.getAttribute('aria-disabled')).not.toBe('true')
    expect(textarea.getAttribute('contenteditable')).not.toBe('true')

    fireEvent.click(workspaceChip)
    fireEvent.click(workspaceProbe)
    expect(workspaceProbe.textContent).toBe('true:1')

    await runtime.sessions.add({
      id: SID,
      summary: { title: 'S', displayTitle: 'S', cwd: '/proj', blank: true },
      snapshot: { blank: true },
    })
    openSession(SID)
    await runtime.flush()

    expect(view.container.querySelector('[data-phase="hero"]')).toBe(root)
    expect(view.container.querySelector('[data-conversation-scroll]')).toBe(scrollBody)
    expect(view.container.querySelector('[data-composer-seat]')).toBe(composerSeat)
    expect(view.container.querySelector<HTMLDivElement>('[data-composer-input]')).toBe(textarea)
    expect(view.getByRole('button', { name: '选择工作区' })).toBe(workspaceChip)
    expect(view.getByTestId('workspace-probe')).toBe(workspaceProbe)
    expect(workspaceProbe.textContent).toBe('true:1')
    expect(textarea.getAttribute('aria-disabled')).not.toBe('true')
    expect(textarea.getAttribute('contenteditable')).toBe('true')
    await runtime.dispose()
  })

  it('the textarea survives the blank→active conversion as the same DOM node', async () => {
    const { runtime } = await bench({ blank: true })
    await runtime.workspaces.update((draft) => {
      draft.items = [{ workspaceId: 'w1', title: 'Proj', path: '/proj', sessionIds: [SID] }] as never
    })
    const view = runtime.renderRoot()
    const hero = view.container.querySelector<HTMLDivElement>('[data-composer-input]')
    expect(hero).not.toBeNull()
    expect(hero!.getAttribute('aria-disabled')).not.toBe('true')

    await runtime.sessions.updateSessionSnapshot(SID, (draft) => {
      draft.blank = false
    })
    expect(view.container.querySelector<HTMLDivElement>('[data-composer-input]')).toBe(hero)
    await runtime.dispose()
  })
})

describe('quoting an assistant reply', () => {
  it('keeps a quoted draft and its attachment in their Session after navigation and a rejected send', async () => {
    const { runtime, openSession, prompt } = await bench()
    onTestFinished(() => runtime.dispose())
    const other = await runtime.sessions.add({ id: 's2' })
    const keepDraft = runtime.sessions.retain(SID, { source: 'testFixture' })
    onTestFinished(() => { keepDraft.release() })
    runtime.slots.register({ name: 'conversation.view', id: 'chat' }, () => (
      <div data-chat-flow-kind="assistant-step"><p>Only the selected reply belongs in the quote.</p></div>
    ))
    const upload = vi.fn(async () => ({
      ok: true as const,
      value: {
        receiptId: 'quote-receipt' as never,
        file: { attachmentId: 'quote-file' as never, name: 'source.txt', bytes: 6 },
      },
    }))
    runtime.fileUpload.upload = upload
    const view = runtime.renderRoot()
    const reply = await view.findByText('Only the selected reply belongs in the quote.')
    const input = runtime.ctx.conversation.input.for(runtime.sessions.scope(SID)!)
    await runtime.sessions.setProjection(SID, 'conversationContinuation', SessionSeq(14))
    expect(view.getByRole('button', { name: '继续生成' })).toBeTruthy()
    const fileInput = view.container.querySelector('input[type=file]')!
    fireEvent.change(fileInput, { target: { files: [new File(['source'], 'source.txt', { type: 'text/plain' })] } })
    await waitFor(() => { expect(upload).toHaveBeenCalledOnce() })
    const attachmentIds = input.state.getSnapshot().attachmentIds
    expect(attachmentIds).toHaveLength(1)
    expect(view.queryByRole('button', { name: '继续生成' })).toBeNull()

    const selection = document.getSelection()!
    selection.setBaseAndExtent(reply.firstChild!, 9, reply.firstChild!, 23)
    fireEvent(document, new Event('selectionchange'))
    fireEvent.click(view.getByRole('button', { name: '引用选中文字' }))
    await waitFor(() => { expect(view.getByRole('textbox').textContent).toContain('> selected reply') })
    act(() => { openSession(other) })
    await runtime.flush()
    const otherInput = runtime.ctx.conversation.input.for(runtime.sessions.scope(other)!)
    expect(otherInput.state.getSnapshot().draft).toBe('')
    expect(otherInput.state.getSnapshot().attachmentIds).toEqual([])

    act(() => { openSession(SID) })
    await runtime.flush()
    expect(view.getByRole('textbox').textContent).toContain('> selected reply')
    expect(input.state.getSnapshot().attachmentIds).toEqual(attachmentIds)
    expect(view.queryByRole('button', { name: '继续生成' })).toBeNull()
    prompt.mockResolvedValueOnce({
      ok: false, error: new RemoteError('session/agent-busy', 'prompt rejected', { reason: 'busy' }),
    })
    fireEvent.click(view.getByRole('button', { name: '发送消息' }))
    await waitFor(() => {
      expect(prompt).toHaveBeenCalledExactlyOnceWith(
        [{ type: 'file', receiptId: 'quote-receipt' }, { type: 'text', text: '> selected reply' }],
        'queue', expect.any(AbortSignal), expect.any(String),
      )
      expect(view.getByRole('textbox').textContent).toContain('> selected reply')
      expect(input.state.getSnapshot().attachmentIds).toEqual(attachmentIds)
    })
  })

  it('appends the chosen text as editable Markdown and sends it in the ordinary prompt', async () => {
    const { runtime, prompt } = await bench()
    onTestFinished(() => runtime.dispose())
    const reply = 'Skip this. Keep *literal* text.\n  缩进要保留。 Skip this too.'
    runtime.slots.register({ name: 'conversation.view', id: 'chat' }, () => (
      <>
        <div data-chat-flow-kind="assistant-step"><pre>{reply}</pre></div>
        <div data-chat-flow-kind="assistant-step"><p>A separate reply.</p></div>
      </>
    ))
    const view = runtime.renderRoot()
    const input = runtime.ctx.conversation.input.for(runtime.sessions.scope(SID)!)
    act(() => { input.setDraft('My draft') })
    const text = (await view.findByText(/Keep \*literal\* text/u)).firstChild!
    const otherReply = view.getByText('A separate reply.').firstChild!
    const selection = document.getSelection()!
    selection.setBaseAndExtent(text, 11, otherReply, 5)
    fireEvent(document, new Event('selectionchange'))
    expect(view.queryByRole('button', { name: '引用选中文字' })).toBeNull()

    selection.setBaseAndExtent(text, 11, text, reply.indexOf(' Skip this too.'))
    fireEvent(document, new Event('selectionchange'))

    fireEvent.click(view.getByRole('button', { name: '引用选中文字' }))
    expect(view.getByRole('textbox').textContent).toContain('> Keep *literal* text.')
    expect(prompt).not.toHaveBeenCalled()
    fireEvent.click(view.getByRole('button', { name: '发送消息' }))
    await waitFor(() => {
      expect(prompt).toHaveBeenCalledExactlyOnceWith(
        [{ type: 'text', text: 'My draft\n\n> Keep *literal* text.\n>   缩进要保留。' }],
        'queue', expect.any(AbortSignal), expect.any(String),
      )
    })
  })
})

describe('prompt rejection through the assembled composer', () => {
  it('renders the promptError alert strip and keeps the draft in the machine', async () => {
    const runtime = await SlotTestRuntime.create()
    const openSession = provideWorkspaceNavigation(runtime)
    runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
    const locale = new LocaleRuntime(runtime.ctx)
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    const prompt = vi.fn<ISession['prompt']>(async () => ({
      ok: false,
      error: new RemoteError('session/agent-busy', 'prompt rejected before acceptance', { reason: 'busy' }),
    }))
    await runtime.sessions.add({
      id: SID,
      summary: { title: 'S', displayTitle: 'S', cwd: '/proj' },
      session: { prompt, loadOlder: vi.fn<ISession['loadOlder']>() },
    })
    openSession(SID)
    await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)
    await runtime.mount({ inject: [...inject], apply })
    const view = runtime.renderRoot()

    const composer = view.container.querySelector<HTMLDivElement>('[data-composer-input]')!
    // Write through the assembled input resolver (contenteditable change
    // events carry no value; the resolver is the public draft write path).
    const conversation = runtime.ctx.get('conversation') as { input: unknown }
    const shell = (conversation.input as InputHub).shell(SID)
    act(() => { shell.setDraft('do not lose this') })
    fireEvent.keyDown(composer, { key: 'Enter' })
    await waitFor(() => { expect(prompt).toHaveBeenCalledOnce() })

    await runtime.sessions.updateSessionSnapshot(SID, (draft) => {
      draft.promptError = {
        op: 'send',
        error: new RemoteError('session/agent-busy', 'prompt rejected before acceptance', { reason: 'busy' }),
      }
    })
    const alert = await view.findByRole('alert')
    expect(alert.textContent).toContain('prompt rejected before acceptance (session/agent-busy)')
    await waitFor(() => {
      expect(shell.snapshot.draft).toBe('do not lose this')
    })
    await runtime.dispose()
  })
})

describe('title projection across assembled surfaces', () => {
  it('one summary update re-labels the current-session crumb', async () => {
    const { runtime } = await bench()
    const view = runtime.renderRoot()
    const hierarchy = view.getByRole('navigation', { name: '会话层级' })
    expect(within(hierarchy).getByText('S').tagName).toBe('SPAN')

    await runtime.sessions.updateSummary(SID, { displayTitle: '修订标题', title: '修订标题' })
    await waitFor(() => {
      expect(within(hierarchy).getByText('修订标题').tagName).toBe('SPAN')
    })
    expect(within(hierarchy).queryByText('S')).toBeNull()
    await runtime.dispose()
  })
})
