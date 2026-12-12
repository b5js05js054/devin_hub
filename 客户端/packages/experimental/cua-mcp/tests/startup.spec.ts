/** REAL Loader command help rejects work before a tools-only transport claims stdin. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { internals, provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { expect, it, onTestFinished } from 'vitest'
import * as Frontend from '../src/index.ts'

it.each([['--help', 0, 'dsh --profile cua-mcp'], ['--unknown', 1, 'unknown option']])('handles %s without claiming stdio or creating an Agent', async (argument, exit, text) => {
  const ctx = new Context()
  const root = await mkdtemp(join(tmpdir(), 'cua-mcp-startup-'))
  const exits: number[] = []
  let out = ''
  let err = ''
  let readyCalls = 0
  const previous = { stdout: internals.stdout, stderr: internals.stderr }
  internals.stdout = { write(chunk) { out += chunk; return true } }
  internals.stderr = { write(chunk) { err += chunk; return true } }
  onTestFinished(async () => {
    internals.stdout = previous.stdout; internals.stderr = previous.stderr
    await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true })
  })
  provideCmdline(ctx, { args: [argument], exit: code => { exits.push(code) }, ready: { onReady() { readyCalls++; return () => {} } } })
  const path = join(root, 'cordis.yml')
  await writeFile(path, `- id: frontend\n  name: cordis:cua\n  config: ${JSON.stringify({ workspace: root })}\n`)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { cua: Frontend, include: Include })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  for (const row of ctx.loader.entries()) await row.fiber?.await()
  expect(exits).toEqual([exit])
  expect(out).toBe('')
  expect(err).toContain(text)
  expect(readyCalls).toBe(0)
  expect(ctx.get('agents')).toBeUndefined()
})
