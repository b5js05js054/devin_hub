// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { SessionPanel } from '../src/client/session-panel/SessionPanel.tsx'
import { SessionId } from '@deepseek-ai/dsh-session/types'

it('presents a panel without docking room as an edge overlay', () => {
  const sessionId = SessionId('overlay')
  const props = {
    sessionId, useVisibility: selector => selector({ pinned: true, overlay: sessionId }),
    useDockable: selector => selector(new Map([[sessionId, false]])), useProbes: selector => selector(new Map()),
    createProbeRef: () => () => {}, toggle: () => {}, closeOverlay: () => {},
    usePanelSections: (selector: (value: readonly []) => unknown) => selector([]),
    usePanelSectionOrder: (selector: (value: undefined) => unknown) => selector(undefined),
    setSectionOrder: () => {}, renderSlot: () => null, t: (key: string) => key,
  } as ComponentProps<typeof SessionPanel>
  const view = render(<SessionPanel {...props} />)
  expect(view.getByRole('complementary').getAttribute('data-session-panel')).toBe('overlay')
  view.unmount()
})
