// @vitest-environment jsdom
/** The optional Connectors tab offers apps individually and preserves defaults-off custom servers. */
import { render, screen, fireEvent } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ConnectorsPage } from '../src/client/ConnectorsPage.tsx'

it('offers one install gesture without installing every app on render', async () => {
  expect(ConnectorsPage, 'Connectors page exists').toBeTypeOf('function')
  const installs: string[] = []
  render(<ConnectorsPage apps={[{ id: 'notion', title: 'Notion', packageName: '@deepseek-ai/dsh-notion', installed: false, enabled: false }]}
    servers={[]} labels={{ title: 'Connectors', install: 'Install', open: 'Manage', enable: 'Enable', disable: 'Disable', add: 'Add MCP server', custom: 'Custom MCP servers' }}
    install={(name: string) => { installs.push(name) }} open={() => {}} setEnabled={() => {}} add={() => {}} />)
  expect(installs).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Install' }))
  expect(installs).toEqual(['@deepseek-ai/dsh-notion'])
})
