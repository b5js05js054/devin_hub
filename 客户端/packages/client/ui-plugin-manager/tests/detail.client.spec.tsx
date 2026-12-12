// @vitest-environment jsdom
/** Long descriptions use the page's resource reader, not effect-owned fetches. */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { SlotTestRuntime, RemoteError, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyResources, inject as resourcesInject, type ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '../src/client/detail-resource.ts'
import { BundleDescription, type BundleDescriptionProps } from '../src/client/BundleDescription.tsx'
import { en } from '../src/client/locales.ts'

type DescriptionOwner = Omit<BundleDescriptionProps, 'useResource'>
type DescriptionInjected = { hooks: { description: ObservableSnapshot<DescriptionOwner> } }

function DescriptionRoot({ useResource, useDescription }: PropsRuntime<'root'> & InjectFace<DescriptionInjected>) {
  return <BundleDescription {...useDescription(value => value)} useResource={useResource} />
}

afterEach(cleanup)
it('renders Markdown and an authorized local image, then retries a failed language read', async () => {
  let failed = false
  const addresses: string[] = []
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  await runtime.mount({ inject: [...resourcesInject], apply: applyResources })
  runtime.ctx.resources.register({ protocol: 'plugin-detail', async *open(address): ReturnType<ResourceProvider<'plugin-detail'>['open']> {
    addresses.push(address)
    yield failed ? { ok: false, error: new RemoteError('plugin-manager/detail-read-failed', 'Read failed', {}) } : { ok: true, value: {
      status: 'found', path: 'docs/intro.md', origin: 'locale', markdown: '# Plugin guide\n![Example](example.png)\n<script>unsafe()</script>',
    } }
  } })
  const props: DescriptionOwner = { name: 'dsh-example', version: '1.0.0', language: 'en',
    imageUrl: (name: string, document: string, path: string) => `https://local.test/api/plugin-manager/detail-file?${new URLSearchParams({ bundle: name, document, path })}`,
    t: makeTranslate(en) }
  const description = createSnapshotStore(props)
  runtime.slots.register({ name: 'root', inject: () => ({ hooks: { description } }) }, DescriptionRoot)
  runtime.renderRoot()
  await waitFor(() => { expect(screen.getByRole('heading', { name: 'Plugin guide' })).toBeTruthy() })
  expect(screen.getByRole('img', { name: 'Example' }).getAttribute('src')).toContain('bundle=dsh-example')
  expect(document.querySelector('script')).toBeNull()
  failed = true
  await act(async () => { description.set({ ...props, language: 'zh' }) })
  await waitFor(() => { expect(screen.getByRole('alert')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => { expect(addresses.at(-1)).toContain('read=1') })
  expect(screen.queryByText('Plugin guide')).toBeNull()
})
