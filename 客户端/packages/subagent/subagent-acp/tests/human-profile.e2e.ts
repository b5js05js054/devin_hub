/** Real dsh launches. Each process and its local text service use the same test-owned home. */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { resolveExampleMode, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const provider = path('../../../../examples/acp-session/provider.patch.yml')
const driver = path('./fixtures/loader/human.patch.yml')

it('resumes a human-selected local ACP text assistant after a full dsh profile restart', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'acp-text-profile-'))
  try {
    if (resolveExampleMode() === 'lib') {
      const profile = join(cwd, '.dsh', 'profiles', 'headless')
      const scoped = join(profile, 'node_modules', '@deepseek-ai')
      await mkdir(scoped, { recursive: true })
      await symlink(path('../'), join(scoped, 'dsh-subagent-acp'), 'junction')
      await writeFile(join(profile, 'package.json'), JSON.stringify({ private: true,
        dependencies: { '@deepseek-ai/dsh-subagent-acp': '*' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'] } },
      }))
    }
    for (const restore of [false, true]) {
      const { stdout } = await runLoaderSmoke({ label: 'ACP human profile', cwd,
        binScript: path('../../../../apps/cli/src/bin.ts'), configPath: provider,
        tsconfigPath: path('../../../../tsconfig.json'), sourceImport: 'tsx/esm',
        binArgs: ['--profile', 'headless', '--patch', provider, '--patch', driver],
        processTimeoutMs: 90_000, env: { ACP_PROFILE_RESTORE: restore ? '1' : '0',
          ACP_TEXT_FIXTURE: path('../../../../examples/acp-session/text-assistant.mjs'),
          DSH_TELEMETRY_DISABLED: '1', DEEPSEEK_API_KEY: '' },
      })
      expect(stdout).toContain(restore ? 'Resumed.' : 'Connected.')
      expect(stdout).toContain('Assistant: pears')
      if (!restore) expect(stdout).toContain('Assistant: Reviewed sample')
    }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}, 190_000)
