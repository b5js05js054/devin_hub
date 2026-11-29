import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

const toolNames = new Map(Object.entries({
  Read: 'read', Write: 'write', Edit: 'edit', Glob: 'glob', Grep: 'grep',
  Bash: process.platform === 'win32' ? 'pwsh' : 'bash',
  WebFetch: 'web_fetch', WebSearch: 'web_search', TodoWrite: 'todo_write',
  AskUserQuestion: 'ask_user_question', Skill: 'skill', LSP: 'lsp', NotebookEdit: 'notebook_edit',
}))
const supportedFields = new Set(['name', 'description', 'tools', 'disallowedTools', 'model', 'color'])

function toolList(value, field) {
  const list = typeof value === 'string' ? value.split(',') : value
  if (!Array.isArray(list)) throw new Error(`${field} 需要逗号分隔的工具名或 YAML 列表，可用 [] 表示空列表`)
  const result = new Set()
  for (const token of list) {
    const name = typeof token === 'string' && token.trim()
    if (!name || !toolNames.has(name)) {
      throw new Error(`${field} 不支持 ${name || '此列表项'}。仅支持已映射的完整工具名，无法执行参数规则`)
    }
    result.add(toolNames.get(name))
    if (field === 'disallowedTools') {
      if (name === 'Bash') { result.add('bash'); result.add('pwsh') }
      if (name === 'Edit' || name === 'Write') result.add('notebook_edit')
    }
  }
  return [...result]
}

/** Read a local Markdown definition as data. Keep the body and metadata from the same file snapshot. */
export function parseClaudeAgent(raw) {
  const match = frontmatter.exec(raw)
  if (!match) return { ok: false, error: 'Claude 专家 Markdown 需要以 --- 包裹的 YAML frontmatter 开头' }
  const { load, FAILSAFE_SCHEMA } = require('js-yaml')
  const options = { schema: FAILSAFE_SCHEMA }
  let fields
  try {
    fields = load(match[1], options)
  } catch (error) {
    const reason = `Claude 专家 frontmatter 无法读取：${error.reason ?? error.message}`
    // A broken project file still owns its declared name. Read only an isolated name scalar for the diagnostic.
    const nameLine = match[1].match(/^name:[ \t]+[^\r\n]+/m)?.[0]
    if (nameLine) {
      try {
        const name = load(nameLine, options)?.name
        if (typeof name === 'string' && name.trim()) return { ok: true, expert: {
          name: name.trim(), title: null, method: null, description: '', claude: { error: reason },
        } }
      } catch { /* Invalid name scalar. The file has no usable identity. */ }
    }
    return { ok: false, error: reason }
  }
  const name = typeof fields?.name === 'string' ? fields.name.trim() : ''
  const description = typeof fields?.description === 'string' ? fields.description.trim() : ''
  if (!name) return { ok: false, error: 'Claude 专家需要非空的 name' }
  const claude = { body: raw.slice(match[0].length) }
  const expert = { name, title: null, method: null, description, claude }
  try {
    if (!description) throw new Error('请为 Claude 专家填写非空的 description')
    for (const key of Object.keys(fields)) {
      if (!supportedFields.has(key)) throw new Error(`不支持 frontmatter 字段 ${key}。请移除此字段后再召唤`)
    }
    if (Object.hasOwn(fields, 'model')) {
      if (typeof fields.model !== 'string') throw new Error('model 须为模型名。移除此字段可使用白岚当前模型')
      claude.notice = 'model 提示已忽略，使用白岚的专家档案模型或当前模型'
    }
    if (Object.hasOwn(fields, 'tools')) claude.allow = toolList(fields.tools, 'tools')
    if (Object.hasOwn(fields, 'disallowedTools')) claude.deny = toolList(fields.disallowedTools, 'disallowedTools')
  } catch (error) {
    // Retain the name so a lower-priority, more permissive definition cannot take its place.
    claude.error = error.message
  }
  return { ok: true, expert }
}
