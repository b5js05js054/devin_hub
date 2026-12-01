/** Limit the shipped profile to historical notebook reading and guarded editing. */
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'notebook-read-session-fixture'
export const inject = ['systemPrompt', 'tools']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless test profile. */
export function apply(ctx) {
  ctx.systemPrompt.section({ name: 'notebook-read-fixture', order: 0, complete: true, text: 'Read historical notebook source and stored outputs without executing cells, then edit the selected cell.' })
  let observed
  let guardedEdit = false
  ctx.on('fs/observed', (target, observation, exec) => {
    if (exec?.name === 'notebook_read' && observation.kind === 'present') {
      observed = { targetKey: target.targetKey, version: observation.version }
    }
  })
  ctx.on('fs/edit-intent', async (target, exec, next) => {
    const guard = await next()
    if (exec?.name === 'notebook_edit') {
      assert.ok(observed, 'notebook_read must observe a file version')
      assert.equal(target.targetKey, observed.targetKey)
      assert.deepEqual(guard, { version: observed.version })
      guardedEdit = true
    }
    return guard
  }, { prepend: true })
  ctx.on('agent/created', async ({ agent }) => {
    agent.ctx.tools.restrict({ allow: ['notebook_read', 'notebook_edit'] })
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'), required: true, text: 'Work in the notebook directory.' })
    const cwd = agent.session.header.cwd
    const path = join(cwd, 'analysis.ipynb')
    const initial = await readFile(path, 'utf8')
    const seeded = JSON.parse(initial)
    const calls = []
    let readSucceeded = false
    let editSucceeded = false
    agent.ctx.on('tools/post-execute', async (exec, result, next) => {
      calls.push(exec.name)
      assert.equal(result.isError, false)
      if (exec.name === 'notebook_read') {
        assert.deepEqual(calls, ['notebook_read'])
        assert.equal(result.value.executed, false)
        assert.equal(result.value.truncated, false)
        assert.equal(result.value.total_cells, 3)
        const total = result.value.cells[1]
        assert.equal(total.cell_id, 'total')
        assert.equal(total.execution_count, 3)
        assert.equal(total.outputs[0].text, '42\n')
        assert.equal(total.outputs[1].text, 'stored warning\n')
        assert.equal(total.outputs[2].text, '42')
        assert.equal(total.outputs[3].text, 'ValueError: historical failure\nTraceback (stored)\nValueError: historical failure')
        assert.deepEqual(result.value.cells[2].outputs[0].media, [
          { mime_type: 'image/png', encoded_bytes: 92 },
          { mime_type: 'text/html', encoded_bytes: 18 },
        ])
        assert.equal(JSON.stringify(result).includes('iVBORw0KGgoAAAANSUhEUg'), false)
        assert.equal(await readFile(path, 'utf8'), initial)
        readSucceeded = true
      } else {
        assert.equal(exec.name, 'notebook_edit')
        assert.equal(readSucceeded, true)
        assert.equal(guardedEdit, true)
        assert.deepEqual(calls, ['notebook_read', 'notebook_edit'])
        assert.equal(result.value.cell_id, 'total')
        assert.equal(result.value.cell_index, 1)
        editSucceeded = true
      }
      return next()
    })
    agent.ctx.on('agent/turn-stopping', async () => {
      assert.equal(readSucceeded, true)
      assert.equal(editSucceeded, true)
      assert.deepEqual(calls, ['notebook_read', 'notebook_edit'])
      const final = JSON.parse(await readFile(path, 'utf8'))
      assert.deepEqual(final.cells[1], { ...seeded.cells[1], source: ['sum([20, 23])'], execution_count: null, outputs: [] })
      assert.deepEqual(final.cells[0], seeded.cells[0])
      assert.deepEqual(final.cells[2], seeded.cells[2])
      assert.deepEqual(final.metadata, seeded.metadata)
      await assert.rejects(access(join(cwd, 'notebook-executed.txt')), { code: 'ENOENT' })
    })
  })
}
