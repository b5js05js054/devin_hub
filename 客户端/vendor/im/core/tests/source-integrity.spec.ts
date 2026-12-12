/**
 * Fixed snapshot identity and licensing are accepted at the package artifact, not a generated build.
 * 固定快照身份与许可在包文件层验收，不依赖生成产物。
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface PinnedFile { path: string; sha256: string; bytes: number }
interface PinnedSources {
  packages: { directory: string; files: PinnedFile[] }[]
  retainedReadmes: { source: string; local: string }[]
}

const repository = new URL('../../../../', import.meta.url)
const fingerprintFile = new URL('vendor/im/source-fingerprints.json', repository)
const overrides: Record<string, string> = {
  "vendor/im/core/src/session.ts": "bb3f6aa04a922dd594595af8a0c2f69d06392482e384ce1a11eab1b7a6f30ac7",
  "vendor/http/src/index.ts": "341025bed8fa6a610d28e9618f0370802198ce9135d0c69c3a78af383642f1da",
  "vendor/im/adapter-qq/tests/mount.ts": "c1406ce196b4d77ac9f6bc695a811a3ac36da61b90e4e2b9e12dc82eb8eebe32"
}

describe('fixed IM source files', () => {
  it('retains each pinned file and MIT notice unless an exact client delta is declared', async () => {
    const sources: PinnedSources = JSON.parse(await readFile(fingerprintFile, 'utf8'))
    const modified: string[] = []
    for (const pkg of sources.packages) {
      const license = await readFile(new URL(`${pkg.directory}/LICENSE`, repository), 'utf8')
      expect(license, pkg.directory).toContain('MIT License')
      const manifest = JSON.parse(await readFile(new URL(`${pkg.directory}/package.json`, repository), 'utf8'))
      expect(manifest.license, pkg.directory).toBe('MIT')
      for (const file of pkg.files) {
        const retained = sources.retainedReadmes.find(candidate => candidate.source === file.path)?.local ?? file.path
        const bytes = await readFile(new URL(retained, repository))
        const digest = createHash('sha256').update(bytes).digest('hex')
        expect(digest, fileURLToPath(new URL(retained, repository))).toBe(overrides[file.path] ?? file.sha256)
        if (Object.hasOwn(overrides, file.path)) modified.push(file.path)
      }
    }
    expect(modified.sort()).toEqual(Object.keys(overrides).sort())
  })
})
