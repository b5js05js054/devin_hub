import { expect, it } from 'vitest'
import { openMemoryHost } from './harness.ts'

// Explicit relevance judgements shared by the literal baseline and the shipped search.
const corpus = [
  ['paper', 'Use uncoated paper for the winter catalogue.', 'Print specification'],
  ['color', 'Apply the violet ink after the proof dries.', 'Press room guide'],
  ['seal', '封样后留存两份纸样。', '印刷清单'],
  ['press', '车间的压印设备每周校准。', '设备日志'],
] as const
const queries = [
  ['winter', ['paper']], ['violet proof', ['color']], ['校准', ['press']], ['清单 纸样', ['seal']], ['unobtainium', []],
] as const

it('reconciles retrieval with the same corpus and relevance labels for literal and multi-term search', async () => {
  const { owner, project } = await openMemoryHost()
  const ws = await project('print')
  const elsewhere = await project('kitchen')
  const labels = new Map<string, string>()
  for (const [label, text, source] of corpus) {
    const row = await owner.propose(ws, text, source)
    await owner.approve(ws, row.id, row.revision)
    labels.set(row.id, label)
  }
  await owner.propose(ws, 'violet proof', 'Unreviewed')
  const foreign = await owner.propose(elsewhere, 'winter violet proof', 'Another project')
  await owner.approve(elsewhere, foreign.id, foreign.revision)
  const removed = await owner.propose(ws, 'winter', 'Withdrawn')
  const approved = await owner.approve(ws, removed.id, removed.revision)
  await owner.erase(ws, removed.id, approved.revision)

  const eligible = owner.list(ws).flatMap(({ id, versions }) => {
    const version = versions.findLast(item => item.approved)
    return version ? [{ id, text: version.text, source: version.source }] : []
  })
  expect(eligible.map(row => labels.get(row.id)).sort()).toEqual(['color', 'paper', 'press', 'seal'])
  const literalCounts = { relevant: 0, falsePositives: 0 }
  const searchCounts = { relevant: 0, falsePositives: 0 }
  for (const [query, expected] of queries) {
    const literal = eligible.filter(row => (row.text + ' ' + row.source).toLowerCase().includes(query)).map(row => labels.get(row.id))
    const found = owner.search(ws, query).map(hit => labels.get(hit.id))
    expect(found).toEqual(expected)
    const relevant = new Set<string>(expected)
    for (const [matches, counts] of [[literal, literalCounts], [found, searchCounts]] as const) {
      for (const id of matches) {
        if (id && relevant.has(id)) counts.relevant++
        else counts.falsePositives++
      }
    }
  }
  expect(literalCounts).toEqual({ relevant: 2, falsePositives: 0 })
  expect(searchCounts).toEqual({ relevant: 4, falsePositives: 0 })
})
