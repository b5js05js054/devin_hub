/** Browser geometry for retained, empty Chat seats inside an expanded process group. */
import { readFile } from 'node:fs/promises'
import { transform } from 'lightningcss'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'

it.each(['before', 'between', 'after'] as const)(
  'does not reserve process spacing for an empty node outlet %s readable rows', async (position) => {
    const modules = await Promise.all(['ChatView', 'ChatGroupSeat'].map(async (name) => {
      const filename = `${name}.module.css`
      const code = await readFile(new URL(`../../../packages/client/ui-chat/src/client/chat/${filename}`, import.meta.url))
      return transform({ filename, code, cssModules: true })
    }))
    const [flow, group] = modules
    const seatClass = flow?.exports?.flowItem?.name
    const contentClass = group?.exports?.content?.name
    if (seatClass === undefined || contentClass === undefined) throw new Error('Missing Chat CSS module exports')
    const browser = await chromium.launch()
    onTestFinished(() => browser.close())
    const page = await browser.newPage()
    const row = (name: string) => `<div class="${seatClass}" data-chat-node-key="${name}"><div data-slot="conversation.chat.node"><div style="height:24px">${name}</div></div></div>`
    const empty = `<div class="${seatClass}" data-chat-node-key="empty"><div data-slot="conversation.chat.node"></div></div>`
    const rows = [row('First tool'), row('Second tool')]
    rows.splice(position === 'before' ? 0 : position === 'between' ? 1 : 2, 0, empty)
    await page.setContent(`<style>${modules.map(module => module.code.toString()).join('\n')}
      [data-slot] { display: contents; }
      </style><div class="${contentClass}" data-step-process-content>${rows.join('')}</div>`)
    const geometry = await page.locator('[data-step-process-content]').evaluate((content) => {
      const first = content.querySelector('[data-chat-node-key="First tool"]')!.getBoundingClientRect()
      const second = content.querySelector('[data-chat-node-key="Second tool"]')!.getBoundingClientRect()
      const empty = content.querySelector('[data-chat-node-key="empty"]')!
      return {
        leading: first.top - content.getBoundingClientRect().top,
        between: second.top - first.bottom,
        trailing: content.getBoundingClientRect().bottom - second.bottom,
        emptyHeight: empty.getBoundingClientRect().height,
        emptyMargin: getComputedStyle(empty).marginTop,
      }
    })
    expect(geometry).toEqual({ leading: 0, between: 6, trailing: 0, emptyHeight: 0, emptyMargin: '0px' })
  },
)
