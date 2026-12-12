// @vitest-environment jsdom
/** Real slot Factory reuse must bind the child Composer rather than the surrounding source. */
import { SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import * as Conversation from '@deepseek-ai/dsh-client-ui-conversation/client'
import { expect, it, vi } from 'vitest'
import { SidechatConversation } from '../src/client/views.tsx'

it('embeds the public Conversation Factory with an independently addressed child Composer', async () => {
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() })
  const runtime = await SlotTestRuntime.create()
  runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(false) }, get: () => stubConfigForm().scope } as never)
  runtime.ctx.provide('uiWorkspace', { openWorkspace: vi.fn(), openSession: vi.fn() } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({ main: { kind: 'keyed', scope: 'root' }, 'settings.general.item': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' }, 'sidechat.conversation': { kind: 'single', scope: 'session' } })
  await runtime.mount(Conversation)
  runtime.slots.register({ name: 'sidechat.conversation' }, SidechatConversation)
  const child = await runtime.sessions.add({ id: 'child', summary: { cwd: 'E:/fixture', origin: 'side' } })
  const reference = runtime.sessions.retain(child, { source: 'sidechat', facets: { conversation: true } })
  const view = runtime.renderSlot('sidechat.conversation', {}, { session: reference })
  expect(view.container.querySelector('[data-conversation-variant=embedded]')?.getAttribute('data-conversation-session')).toBe(child)
  expect(view.container.querySelector('[contenteditable=true]')).not.toBeNull()
  expect(view.container.querySelector('[data-composer-seat]')).not.toBeNull()
  reference.release()
  await runtime.dispose()
}, 30_000)
