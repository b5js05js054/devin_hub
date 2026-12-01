import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const clientUrl = new URL('../lib/client.js', import.meta.url)
const require = createRequire(import.meta.url)
let client
runInNewContext(readFileSync(clientUrl, 'utf8'), {
  window: {
    __ModuleLoader__: {
      load({ factory }) { client = factory(require) },
    },
  },
}, { filename: fileURLToPath(clientUrl) })

const codec = client.EXPERT_SOURCES_DESCRIPTORS.find(row => row.method === 'getSources').result
const expertFile = {
  file: 'frontend-engineer.md',
  slug: 'frontend-engineer',
  name: 'frontend-engineer',
  title: '前端工程师',
  enabled: true,
  shadowed: false,
  disabled: false,
  custom: false,
}

function sourcesSnapshot(files) {
  return {
    revision: 1,
    sources: [{
      id: 'bundled-core',
      name: '白岚专家',
      upstream: '',
      license: 'MIT',
      installedVersion: null,
      enabled: true,
      builtin: true,
      status: 'ok',
      statusDetail: null,
      lastUpdated: null,
      files,
    }],
    mirrorPrefixes: [],
    conflicts: [],
  }
}

for (const [access, schema] of [['schema', codec.schema], ['create()', codec.create()]]) {
  test(`getSources ${access} accepts an empty files list`, () => {
    const parsed = schema.parse(sourcesSnapshot([]))
    assert.equal(parsed.sources.length, 1)
    assert.ok(Array.isArray(parsed.sources[0].files))
    assert.equal(parsed.sources[0].files.length, 0)
  })

  test(`getSources ${access} parses a bundled expert file without throwing`, () => {
    let parsed
    assert.doesNotThrow(() => { parsed = schema.parse(sourcesSnapshot([expertFile])) })
    assert.equal(parsed.sources.length, 1)
    assert.equal(parsed.sources[0].files.length, 1)
    assert.deepEqual({ ...parsed.sources[0].files[0] }, expertFile)
  })
}
