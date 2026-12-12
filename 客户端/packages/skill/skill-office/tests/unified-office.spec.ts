/** Catalog discovery exposes one Office entry while legacy named invocations remain usable. */
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillOffice from '../src/index.ts'
import { expect, it } from 'vitest'

it('advertises a single Office skill and permits direct legacy names without extra catalog entries', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(SkillOffice)
    const skills = await ctx.skills.list()
    expect(skills.filter(skill => skill.invocation.modelInvocable).map(skill => skill.name)).toEqual(['office'])
    const office = await ctx.skills.get('office')
    expect(office?.content).toContain('document_render')
    expect(office?.content).toContain('document_convert')
    expect(office?.content).toContain('document_recalculate')
    const compatibility = new Context()
    try {
      await compatibility.plugin(SkillRegistry)
      await compatibility.plugin(SkillOffice, { legacySkills: true })
      for (const name of ['office-docx', 'office-pptx', 'office-xlsx', 'office-render', 'office-recalculate', 'office-export-pdf']) {
        expect((await compatibility.skills.get(name))?.content.length).toBeGreaterThan(100)
      }
    } finally { await compatibility.fiber.dispose() }
  } finally { await ctx.fiber.dispose() }
})

it('loads unified operations without resolving the legacy CLI and uses the deployed Python guidance', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(SkillOffice, { legacySkills: false, cli: false })
    const office = await ctx.skills.get('office')
    expect(office?.content).toContain('load_workspace_dependencies')
    expect(office?.content).not.toContain('Bundled Python includes `pypdf`')
    expect(office?.content).toContain('Copy')
  } finally { await ctx.fiber.dispose() }
})
