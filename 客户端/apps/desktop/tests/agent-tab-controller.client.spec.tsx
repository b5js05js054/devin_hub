// @vitest-environment jsdom
/** Same-page browser input reaches React's controlled form state. */
import { EventEmitter } from 'node:events'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { AgentTabController } from '../src/agent-tab-controller.ts'

it('updates controlled text and checkbox state instead of only their DOM properties', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Form() {
    const [value, setValue] = useState('before')
    const [checked, setChecked] = useState(false)
    const [tick, setTick] = useState(0)
    return <><input aria-label="Name" value={value} onChange={(event) =>{  setValue(event.target.value) }} />
      <input type="checkbox" checked={checked} onChange={(event) =>{  setChecked(event.target.checked) }} />
      <button onClick={() =>{  setTick(tick + 1) }}>Render</button>
      <output>{value}:{String(checked)}:{tick}</output></>
  }
  const events = new EventEmitter()
  let attached = false
  const controller = new AgentTabController({
    getURL: () => 'https://example.test/', getTitle: () => 'Form', isDestroyed: () => false,
    debugger: {
      attach: () => { attached = true }, detach: () => { attached = false }, isAttached: () => attached,
      on: events.on.bind(events), off: events.off.bind(events),
      sendCommand: async (method, params) => {
        if (method === 'DOM.getDocument') return { root: { backendNodeId: 1 } }
        if (method === 'Runtime.evaluate') {
          try {
            const value: unknown = window.eval(String(params?.expression))
            return { result: { value } }
          }
          catch (error) { return { exceptionDetails: { text: String(error) } } }
        }
        return {}
      },
    },
  }, '.', () => true)
  try {
    await act(async () => { root.render(<Form />) })
    await controller.run([['snapshot', '-i']], new AbortController().signal)
    await act(async () => {
      const output = await controller.run([['fill', '@e1', 'after']], new AbortController().signal)
      expect(output.results.every(row => row.success)).toBe(true)
    })
    expect(host.querySelector('output')?.textContent).toBe('after:false:0')
    await act(async () => {
      const output = await controller.run([['type', '@e1', '-typed'], ['check', '@e2']], new AbortController().signal)
      expect(output.results.every(row => row.success)).toBe(true)
    })
    expect(host.querySelector('output')?.textContent).toBe('after-typed:true:0')
    await act(async () => { host.querySelector('button')!.click() })
    expect(host.querySelector('input')?.value).toBe('after-typed')
    expect(host.querySelector('output')?.textContent).toBe('after-typed:true:1')
  } finally { await act(async () => { root.unmount() }); host.remove(); vi.unstubAllGlobals() }
})
