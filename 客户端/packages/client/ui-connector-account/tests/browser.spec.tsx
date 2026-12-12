// @vitest-environment jsdom
/** Account UI delegates only explicit human gestures to the Host-owned account. */
import { render, screen, fireEvent } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { ComponentProps } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConnectorAccountEntry, ConnectorOperationId } from '../src/types.ts'
import type { ConnectorAccountsState } from '../src/client/types.ts'
import { ConnectorAccountSectionEntry } from '../src/client/components.tsx'

it('shows a disconnected account and starts consent only after its button is clicked', async () => {
  expect(ConnectorAccountSectionEntry, 'account browser section exists').toBeTypeOf('function')
  const starts: string[] = []
  const account: ConnectorAccountEntry = {
    key: 'mcp:notion',
    copy: { title: 'Notion', hint: 'Connect your account',
      activation: { title: 'Notion', body: 'Connect your account', connect: 'Connect' } },
    display: { phase: 'disconnected', status: 'Not connected',
      buttons: [{ label: 'Connect', command: { kind: 'start', operation: 'connect' } }], notes: [] },
  }
  const state: ConnectorAccountsState = { linked: true, accounts: new Map([['mcp:notion', account]]), notice: undefined }
  const props: ComponentProps<typeof ConnectorAccountSectionEntry> = {
    account: 'mcp:notion', useConnectorAccounts: select => select(state),
    resolveText: text => typeof text === 'string' ? text : text.en,
    start: async (_key, operation) => { starts.push(operation); return { ok: true, value: brandString<ConnectorOperationId>('attempt') } },
    cancel: async () => ({ ok: true, value: undefined }), follow() {}, failed() {}, dismissNotice() {}, t: key => key,
  }
  render(<ConnectorAccountSectionEntry {...props} />)
  expect(starts).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  expect(starts).toEqual(['connect'])
})
