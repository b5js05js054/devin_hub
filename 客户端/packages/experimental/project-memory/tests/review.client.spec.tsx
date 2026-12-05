// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type {} from '../src/client/index.ts'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { Panel } from '../src/client/Panel.tsx'

it('requires a project selection before the reviewer can enter project data', () => {
  const unavailable = () => { throw new Error('Choose a project first') }
  render(<Panel t={key => key} useWorkspaces={select => select({ items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })}
    useResource={unavailable} propose={unavailable} correct={unavailable} approve={unavailable} remove={unavailable} search={unavailable} />)
  expect(screen.queryByRole('combobox', { name: 'project' })).not.toBeNull()
  expect(screen.queryByRole('button', { name: 'propose' })).toBeNull()
})
