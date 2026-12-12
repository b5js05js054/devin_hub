// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { BuiltinConfiguration } from '../src/client/BuiltinConfiguration.tsx'

afterEach(cleanup)
it('opens the existing inventory and effective configuration pages from one Plugins tab', () => {
  const pages: string[] = []
  render(<BuiltinConfiguration useBuiltinTabs={selector => selector([{ id: 'all', label: 'Plugin list' }, { id: 'effective', label: 'Effective configuration' }])}
    renderSlot={(_name, _owner, options) => { pages.push(options?.only ?? ''); return <p>{options?.only === 'all' ? 'Read-only inventory' : 'Current Session configuration'}</p> }} />)
  expect(screen.getByText('Read-only inventory')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Effective configuration' }))
  expect(screen.getByText('Current Session configuration')).toBeTruthy()
  expect(pages.at(-1)).toBe('effective')
})
