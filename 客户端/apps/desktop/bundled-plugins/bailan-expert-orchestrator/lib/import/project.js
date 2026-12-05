import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const reservedDevice = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const fields = new Set(['name', 'description', 'title', 'version', 'requiresSkills'])

function issue(message) {
  throw new Error('project-import/' + message)
}

function singleLine(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) issue('field')
  return value.trim()
}

function projectName(value) {
  const name = singleLine(value, 64)
  if (!namePattern.test(name) || reservedDevice.test(name)) issue('name')
  return name
}

/** Read the selected Markdown as data and build a definition for the existing project loader. */
export function parseImport({ kind, source, text }) {
  if (kind !== 'expert' && kind !== 'skill') issue('kind')
  source = singleLine(source, 160)
  if (!/\.md$/i.test(source) || /[\\/:<>|"?*]/.test(source)) issue('source')
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 65536 || text.includes('\0')) issue('file')
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!front || front[1].length > 8192) issue('frontmatter')
  const { load, FAILSAFE_SCHEMA } = require('js-yaml')
  let meta
  try { meta = load(front[1], { schema: FAILSAFE_SCHEMA }) }
  catch (error) { throw new Error('project-import/frontmatter', { cause: error }) }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) issue('frontmatter')
  if (Object.keys(meta).some(key => !fields.has(key))) issue('unsupported-field')
  const name = projectName(meta.name)
  const description = singleLine(meta.description, 512)
  const version = meta.version === undefined ? createHash('sha256').update(text).digest('hex').slice(0, 12) : singleLine(meta.version, 64)
  const title = meta.title === undefined ? undefined : singleLine(meta.title, 128)
  const dependencies = meta.requiresSkills ?? []
  if (!Array.isArray(dependencies) || dependencies.length > 32) issue('dependencies')
  const requiresSkills = [...new Set(dependencies.map(projectName))]
  const body = text.slice(front[0].length).trim()
  if (!body) issue('body')
  const path = kind === 'expert' ? '.dsh/experts/' + name + '.md' : '.dsh/skills/' + name + '/SKILL.md'
  const metadata = ['---', 'name: ' + name, 'description: ' + JSON.stringify(description)]
  if (title !== undefined && kind === 'expert') metadata.push('title: ' + title)
  metadata.push('import-source: ' + JSON.stringify(source), 'import-version: ' + JSON.stringify(version))
  if (requiresSkills.length) metadata.push('requiresSkills: ' + JSON.stringify(requiresSkills))
  return { kind, name, description, version, source, path, body, requiresSkills, document: [...metadata, '---', '', body, ''].join('\n') }
}
