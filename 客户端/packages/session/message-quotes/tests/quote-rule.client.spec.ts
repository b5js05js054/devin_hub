/** UserText quote nodes preserve source coordinates and literal contents. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { UserTextRegistry } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation/user-text-registry.ts'
import { quoteRule } from '../src/client/quote-rule.ts'

function evaluator() {
  const ctx = new Context()
  const registry = new UserTextRegistry(ctx)
  registry.register(quoteRule)
  onTestFinished(() => ctx.fiber.dispose())
  return registry.createEvaluator()
}

it('keeps references and Markdown literal inside one quote and preserves the source', () => {
  const evaluate = evaluator()
  const text = 'before\n\n> @file.ts /review **literal**\n\nafter'
  const nodes = evaluate({ text, facts: {} })
  expect(nodes.filter(node => node.id === 'quote')).toEqual([{
    id: 'quote', start: 8, end: 38, data: { text: '@file.ts /review **literal**' },
  }])
  expect(nodes.map(node => text.slice(node.start, node.end)).join('')).toBe(text)
  expect(evaluate({ text, facts: {} })).toBe(nodes)
})

it('displays one adjacent blank line as a space and each extra newline as a line break', () => {
  const text = '> first\n\nanswer\n\n\n> second\n\n\n> third\n\n\n\nnext\ncontinue'
  const nodes = evaluator()({ text, facts: {} })
  expect(nodes.map(node => node.id === 'quote' ? node.data.text : node.id === 'text' ? node.data.display ?? node.data.text : '').join(''))
    .toBe('first answer\nsecond\nthird\n\nnext\ncontinue')
})

it('does not reinterpret a nested quote marker', () => {
  expect(evaluator()({ text: '> > nested', facts: {} }))
    .toEqual([{ id: 'quote', start: 0, end: 10, data: { text: '> nested' } }])
})
