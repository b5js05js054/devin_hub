/** Hoc registration and winner selection through the public registry. */
import { expect, it } from 'vitest'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'hoc.core.layers': { kind: 'hoc'; scope: 'root'; owner: { label: string } }
  }
}

function Frame({ renderSlot }: PropsRenderSlots<'hoc.core.layers'>) {
  return renderSlot('hoc.core.layers', { label: 'body' }, { children: 'content' })
}

function Layer({ children }: PropsRuntime<'hoc.core.layers'>) {
  return children
}

it('selects one priority winner per dispatch key and layer id without losing other layers', () => {
  const core = new SlotCore()
  core.register({ name: 'root', children: { 'hoc.core.layers': { kind: 'hoc', scope: 'root' } } }, Frame)
  core.register({ name: 'hoc.core.layers', id: 'decorate', order: 20 }, Layer)
  core.register({ name: 'hoc.core.layers', id: 'outer', order: 10 }, Layer)
  core.register({ name: 'hoc.core.layers', id: 'decorate', key: 'math', order: 30 }, Layer)
  const disposeShadow = core.register({
    name: 'hoc.core.layers', id: 'decorate', key: 'math', order: 40, priority: -1,
  }, Layer)

  expect(core.entriesOfSlot('hoc.core.layers').map(entry => entry.options)).toEqual([
    { id: 'decorate', key: 'math', order: 40, priority: -1 },
    { id: 'outer', order: 10 },
    { id: 'decorate', order: 20 },
  ])
  expect(core.entries('hoc.core.layers')).toHaveLength(4)
  disposeShadow()
  expect(core.entriesOfSlot('hoc.core.layers').map(entry => entry.options)).toEqual([
    { id: 'outer', order: 10 },
    { id: 'decorate', order: 20 },
    { id: 'decorate', key: 'math', order: 30 },
  ])
})

it('rejects duplicate layer cells at the same priority and names the registered occupant', () => {
  const core = new SlotCore()
  core.register({ name: 'root', children: { 'hoc.core.layers': { kind: 'hoc', scope: 'root' } } }, Frame)
  core.register({ name: 'hoc.core.layers', id: 'decorate', key: 'math', registrant: 'math-plugin' }, Layer)
  expect(() => core.register({ name: 'hoc.core.layers', id: 'decorate', key: 'math' }, Layer))
    .toThrow(/hoc.*id "decorate".*key "math".*priority 0.*math-plugin/)
  core.register({ name: 'hoc.core.layers', id: 'decorate' }, Layer)
  expect(() => core.register({ name: 'hoc.core.layers', id: 'decorate' }, Layer))
    .toThrow(/hoc.*id "decorate".*priority 0/)
})

it('rejects a dynamically loaded layer without an id before publishing it', () => {
  const core = new SlotCore()
  core.register({ name: 'root', children: { 'hoc.core.layers': { kind: 'hoc', scope: 'root' } } }, Frame)
  expect(() => Reflect.apply(core.register, core, [{ name: 'hoc.core.layers', key: 'math' }, Layer]))
    .toThrow('hoc slot "hoc.core.layers" requires options.id')
  expect(core.entries('hoc.core.layers')).toEqual([])
})
