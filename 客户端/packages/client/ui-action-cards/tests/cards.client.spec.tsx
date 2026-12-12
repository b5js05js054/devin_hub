// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { CardFrame } from '../src/client/Card.tsx'
import type { ActionCardId } from '../src/types.ts'

afterEach(cleanup)
it('a completed card renders without an action request and requires an explicit click', async () => {
  const actions: string[] = []
  render(<CardFrame proposal={{ cardId: 'one' as ActionCardId, turn: 0, action: 'unknown', title: 'Optional task', brief: 'Review first', details: {} }}
    decision={undefined} act={async verb => { actions.push(verb); return { status: 'accepted' } }}
    labels={{ dismiss: 'Not now', failed: 'Request failed', pending: 'Working' }} renderBody={undefined} />)
  expect(screen.getByRole('region', { name: 'Optional task' })).toBeTruthy()
  expect(actions).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  expect(actions).toEqual(['dismiss'])
})
