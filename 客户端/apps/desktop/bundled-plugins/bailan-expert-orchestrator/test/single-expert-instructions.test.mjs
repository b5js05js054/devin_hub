import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import yaml from 'js-yaml'
import { parseGestureMount } from '../lib/expert-gestures.js'

const root = new URL('../', import.meta.url)
const text = path => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n')
// Preserve Cordis expressions while reading the persona from the registered declaration.
const schema = yaml.DEFAULT_SCHEMA.extend([new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar' })])
const manifest = JSON.parse(text('package.json'))
const declaration = text(manifest.dsh.bundle.patch)
const patch = yaml.load(declaration, { schema })
const { plugins } = patch.flatMap(edit => edit.insert ?? []).find(row => row.config?.id === 'expert-orchestrator').config
const persona = rows => rows.find(row => row.name === '@deepseek-ai/dsh-persona').config.prefix
const protocol = text('skills/expert-orchestration/SKILL.md')

test('the selected desktop preset gives native and PTC callers a usable orchestration skill call', () => {
  const prefix = persona(plugins)
  assert.equal(prefix, persona(yaml.load(text('agent.cordis.yml'), { schema })))
  assert.ok(plugins.some(row => row.name === '@deepseek-ai/dsh-tool-skill' && !row.disabled))
  const mount = parseGestureMount(declaration, 'test-home')
  assert.ok(mount.dirs.includes(join('test-home', '.agent-presets', 'expert-orchestrator', 'skills')))
  const metadata = yaml.load(protocol.split(/^---$/mu)[1])
  assert.equal(metadata.name, 'expert-orchestration')
  assert.notEqual(metadata['disable-model-invocation'], true)

  const calls = {
    native: /`skill\((\{[^`\n]+\})\)`/u,
    ptc: /`return await tools\.skill\((\{[^`\n]+\})\)`/u,
  }
  for (const [mode, pattern] of Object.entries(calls)) {
    const call = prefix.match(pattern)
    assert.ok(call, `${mode}: the preset must show how to obtain the full skill result`)
    assert.deepEqual(JSON.parse(call[1]), { name: metadata.name })
  }
})

test('the ordinary root offers the same single-choice plan card through native and PTC', () => {
  assert.ok(plugins.some(row => row.name === '@deepseek-ai/dsh-tool-ask-user' && !row.disabled))
  assert.match(persona(plugins), /ask_user_question/u)
  for (const [mode, pattern] of [
    ['native', /`ask_user_question\((\{[^`\n]+\})\)`/u],
    ['PTC', /`return await tools\.ask_user_question\((\{[^`\n]+\})\)`/u],
  ]) {
    const call = protocol.match(pattern)
    assert.ok(call, `${mode}: the review example must call the tool and return its answer`)
    const { questions } = JSON.parse(call[1])
    assert.equal(questions.length, 1)
    const [question] = questions
    assert.equal(question.id, 'expert-plan-confirmation')
    assert.equal(question.multi_select, false)
    assert.ok(question.question.trim())
    assert.deepEqual(question.options.map(option => option.label), ['同意执行', '调整方案'])
  }
})

test('the root dispatches only after an explicit approval and asks again about revisions', () => {
  const review = protocol.match(/\*\*第 2 段·批准([\s\S]*?)\*\*第 3 段/u)[1]
  assert.match(review, /answers\[\]\.selected/u)
  assert.match(review, /\["同意执行"\][^。\n]*`custom`[^。\n]*才[^。\n]*实施专家/u)
  assert.match(review, /调整方案[^。\n]*`custom`[^。\n]*修订[^。\n]*再次/u)
  assert.match(review, /跳过[^。\n]*超时[^。\n]*工具失败[^。\n]*待批准/u)
  assert.match(review, /正式计划模式[^。\n]*exit_plan_mode/u)
  assert.match(protocol, /子专家[^。\n]*交回主会话/u)
})

test('a solo brief can be sent to a roster expert and delivered in the final reply', () => {
  const section = protocol.match(/^## 5\.[^\n]*\n([\s\S]*?)^## /mu)[1]
  const example = section.match(/^```json\n([\s\S]*?)^```/mu)
  assert.ok(example, 'the dispatch instructions need a usable single-expert example')
  const { expert, task, readOnly } = JSON.parse(example[1])
  const definition = yaml.load(text(`skills/expert-orchestration/experts/${expert}.md`).split(/^---$/mu)[1])
  assert.equal(definition.name, expert)
  assert.equal(readOnly, true)
  assert.match(task, /只读/u)
  assert.match(task, /回复/u)
  assert.doesNotMatch(task, /persona|扮演|署名|bus\.py|coordinator/iu)
  assert.doesNotMatch(section, /<专家提示词全文>|五行逐字置前|固定段.{0,60}署名/u)
  assert.match(section, /宿主.{0,8}回传.{0,16}回复/u)
  assert.doesNotMatch(persona(plugins), /给召唤方\/协调者的回复只保留精简摘要/u)
})

test('the caller collects background receipts, consumes direct results, and stops on refusal', () => {
  const guidance = protocol.match(/\*\*等待纪律\*\*([\s\S]*?)^## /mu)[1]
  assert.match(guidance, /(?:只有|仅当)[^\n]*jobId/u)
  assert.match(guidance, /job_output\(\{\s*job_id:\s*jobId\s*\}\)/u)
  for (const result of ['answer', 'results']) assert.ok(guidance.includes(result), result)
  assert.match(guidance, /拒绝.{0,20}安全中断.{0,20}停止/u)
})

test('independent ready work is batched by dependency and non-overlapping write scope', () => {
  const section = protocol.match(/^## 3\.[^\n]*\n([\s\S]*?)^## 4\./mu)[1]
  assert.match(section, /就绪且无依赖[^。\n]*优先[^。\n]*summon_experts/u)
  assert.match(section, /写入范围互不重叠/u)
  assert.match(section, /同一文件|前置任务/u)
  assert.doesNotMatch(section, /同一仓库同一时间只委派一个写型专家|分批串行提交/u)
  assert.match(section, /readOnly[^。\n]*不是权限沙盒/u)
})

test('the caller can choose background delivery and uses acceptance rather than a fixed tool-count budget', () => {
  assert.match(protocol, /background: true/u)
  assert.match(protocol, /background: false/u)
  assert.match(protocol, /工具次数[^。\n]*计划估算[^。\n]*非硬上限/u)
  assert.match(protocol, /超出估算[^。\n]*检查点/u)
})

test('the caller retrieves spilled results and treats unobserved execution settings as unknown', () => {
  assert.match(protocol, /delivery[.]truncated/u)
  assert.match(protocol, /delivery[.]spill[.]retrievalHint/u)
  assert.match(protocol, /不[^。\n]*重复派工/u)
  assert.match(protocol, /execution[^。\n]*unknown/u)
})
