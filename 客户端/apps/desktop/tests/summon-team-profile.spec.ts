import { glob, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { execa } from 'execa'
import { expect, it } from 'vitest'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'

function text(message: Pick<Message, 'content'>) {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
}

it('reads the root board and delivers a follow-up to a fresh expert with its actual preset', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'summon-team-profile-'))
  const home = join(cwd, '.dsh')
  const profile = join(home, 'profiles', 'headless')
  try {
    const modules = join(profile, 'node_modules', '@deepseek-ai')
    await mkdir(modules, { recursive: true })
    await writeFile(join(profile, 'package.json'), JSON.stringify({
      name: 'dsh-profile-headless', private: true,
      dependencies: { '@deepseek-ai/dsh-experimental-agent-team-profile': 'workspace:^' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@deepseek-ai/dsh-experimental-agent-team-profile'] } },
    }))
    // The Desktop runtime supplies the CLI and the expert plugin's dsh-tools peer.
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(fileURLToPath(new URL('../../cli', import.meta.url)), join(modules, 'dsh'), linkType)
    await symlink(fileURLToPath(new URL('../../../packages/core/tools', import.meta.url)), join(modules, 'dsh-tools'), linkType)
    const expertPlugin = stageDesktopExpertBundle(profile)
    const fixtureModel = new URL('../../../packages/experimental/tool-agent-team/tests/summon-team-model.mjs', import.meta.url).href
    await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-deepseek
  disabled: true
- id: session-title-llm
  disabled: true
- id: tools
  config: { mode: native }
- id: session-persistence-jsonl
  config: { root: ${JSON.stringify(join(home, 'sessions'))}, compression: none }
- insert:
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config: { default: standard }
    - id: preset-standard
      name: '@deepseek-ai/dsh-agent-preset'
      config: { id: standard, plugins: [] }
    - id: expert-plugin
      name: '${expertPlugin}'
      config: { autoClaim: false }
    - id: expert-model
      name: '${fixtureModel}'
`)
    const launch = resolveExampleLaunch({
      srcBin: fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url)),
      sourceImport: 'tsx/esm',
      tsconfigPath: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
      configArgs: ['--profile', 'headless', 'LEAD_PRIVATE_HISTORY: ask for a review via the shared board.'],
      env: { DSH_HOME: home, DSH_AGENTS_HOME: join(cwd, '.agents'), DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: '' },
    })
    const result = await execa(launch.command, launch.args, { cwd, env: launch.env, input: '', timeout: 90_000, reject: false })
    expect(result.exitCode, result.stderr + '\n' + result.stdout).toBe(0)
    expect(result.stdout, result.stderr).toContain('Reviewer found Blue checklist. Reviewer received the orange checklist.')

    const logs: { header: SessionHeader; events: SessionEvent[] }[] = []
    const sessions = join(home, 'sessions')
    for await (const file of glob('**/*.jsonl', { cwd: sessions })) {
      const [header, ...events] = (await readFile(join(sessions, file), 'utf8')).trim().split('\n')
      logs.push({ header: JSON.parse(header!) as SessionHeader, events: events.map(line => JSON.parse(line) as SessionEvent) })
    }
    expect(logs.map(log => log.header.delegationDepth).sort()).toEqual([0, 1])
    const parent = logs.find(log => log.header.delegationDepth === 0)!
    const child = logs.find(log => log.header.parentSession === parent.header.id)!
    const calls = parent.events.filter(event => event.type === 'tool/call').map(event => event.data)
    expect(calls.map(call => [call.callId, call.name])).toEqual([
      ['make-task', 'team_task_create'], ['ask-reviewer', 'summon_expert'],
      ['find-reviewer', 'list_agents'], ['update-reviewer', 'send_message'],
    ])
    const receipts = parent.events.filter(event => event.type === 'tool/result').map(event => event.data.message)
    expect(receipts.map(receipt => [receipt.toolCallId, receipt.isError])).toEqual(calls.map(call => [call.callId, false]))
    const summoned: unknown = JSON.parse(text(receipts[1]!))
    expect(summoned).toMatchObject({
      expert: 'generalist', answer: 'Reviewer found Blue checklist.',
      execution: { toolMode: { value: 'native', source: 'request-header' } }, delivery: { truncated: false },
    })
    const roster = JSON.parse(text(receipts[2]!)) as { target: string; role: string; description?: string }[]
    expect(roster.find(row => row.target === 'subagent:' + child.header.id)).toMatchObject({
      role: 'subagent', description: 'expert:generalist',
    })
    expect(JSON.parse(calls[3]!.arguments)).toEqual({ target: 'subagent:' + child.header.id, message: 'Include the orange checklist.' })
    const sent = JSON.parse(text(receipts[3]!)) as { sent: boolean; messageId: string }
    expect(sent).toMatchObject({ sent: true, messageId: expect.any(String) as string })
    const followup = child.events.filter(event => event.type === 'user/message').map(event => event.data)
      .find(message => message.id === sent.messageId)
    expect(followup).toBeDefined()
    expect(followup!.source).toMatchObject({ kind: 'agent-message', senderSessionId: parent.header.id })
    expect(followup!.content).toContainEqual({ type: 'text', text: 'Include the orange checklist.' })
    expect(child.events.filter(event => event.type === 'assistant/message').map(event => text(event.data.message)).filter(Boolean))
      .toEqual(['Reviewer found Blue checklist.', 'Reviewer received the orange checklist.'])
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}, 105_000)
