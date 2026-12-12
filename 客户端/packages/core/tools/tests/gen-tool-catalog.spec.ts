/**
 * Guarantee tests for the tool-schema catalog generator (`scripts/gen-tool-catalog.ts`).
 */

import { describe, expect, it } from 'vitest'
import {
  assertManifestComplete,
  assertToolsHarvested,
  collectToolCatalog,
  render,
  type ToolCatalog,
  type ToolPackage,
} from '../../../../scripts/gen-tool-catalog.ts'

/** JSON Schema shape enough to reach the values AST extraction can't. */
interface JsonSchema {
  type: string
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  enum?: string[]
  required?: string[]
}

describe('gen-tool-catalog collectToolCatalog', () => {
  it('boots every shipped tool package and harvests its model-facing schemas', async () => {
    const catalog = await collectToolCatalog()
    const names = catalog.flatMap(entry => entry.schemas.map(s => s.name)).sort()
    expect(names).toEqual([
      'ask_user_question', 'bash', 'bash', 'browser', 'change_host', 'cordis_inspect_list',
      'cordis_inspect_query',
      'create_goal', 'create_worktree', 'document_convert', 'document_recalculate', 'document_render',
      'edit', 'exit_plan_mode', 'get_goal', 'glob', 'grep',
      'interrupt_agent', 'interrupt_agent', 'job_kill', 'job_list', 'job_output',
      'list_agents', 'list_agents', 'list_mcp_resource_templates', 'list_mcp_resources',
      'list_session', 'list_subagent_models', 'list_workspace', 'load_workspace_dependencies',
      'lsp', 'notebook_edit', 'notebook_read',
      'plugin_manager', 'plugin_market', 'present', 'pwsh', 'pwsh', 'ralph',
      'read', 'read_image', 'read_mcp_resource', 'run_code', 'run_code', 'schedule_create', 'schedule_delete',
      'schedule_list', 'schedule_update', 'send_message', 'send_message', 'session_event_read', 'session_event_search',
      'session_event_trace', 'session_search', 'session_send_message', 'session_trace', 'skill', 'spawn_teammate',
      'stagehand_act', 'stagehand_extract', 'stagehand_navigate', 'stagehand_observe', 'stagehand_screenshot', 'stagehand_tabs',
      'str_replace_editor', 'subagent', 'subagent_oar', 'team_task_create',
      'team_task_get', 'team_task_list', 'team_task_update', 'terminal_close', 'terminal_list',
      'terminal_open', 'terminal_read', 'terminal_send', 'terminal_signal', 'todo_write',
      'update_goal', 'wait_agent', 'wait_agent', 'web_fetch', 'web_search', 'workflow', 'working_directory', 'write',
    ])
    // Every tool carries a JSON-Schema `parameters` object (what the model sees).
    for (const entry of catalog) {
      for (const schema of entry.schemas) {
        expect((schema.parameters as unknown as JsonSchema).type).toBe('object')
      }
    }
    const directory = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-working-directory')
    expect(directory?.sources.working_directory).toBe('packages/session/tool-working-directory/src/index.ts')
    const parameters = directory?.schemas[0]?.parameters
    expect(parameters).toHaveProperty('properties.cd.type', 'string')
    expect(parameters?.required ?? []).not.toContain('cd')
  })

  it('resolves a runtime-spread enum to its literal members (the payoff over AST)', async () => {
    const catalog = await collectToolCatalog()
    const todo = catalog
      .flatMap(entry => entry.schemas)
      .find(s => s.name === 'todo_write')
    // `todo-todo` writes `enum: [...STATUSES]` — a source AST would see the
    // spread, not the values. Booting yields the shipped enum literals.
    const status = (((todo?.parameters as unknown as JsonSchema).properties?.todos)?.items)?.properties?.status
    expect(status?.enum).toEqual(['pending', 'in_progress', 'completed'])
  })

  it('attributes each harvested tool with its registering plugin source', async () => {
    const catalog = await collectToolCatalog()
    const bash = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-bash')
    expect(bash?.sources.bash).toBe('packages/shell/tool-bash/src/index.ts')
    const control = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-subagent-control')
    expect(control?.sources).toEqual({
      interrupt_agent: 'packages/subagent/tool-subagent-control/src/index.ts',
      list_agents: 'packages/subagent/tool-subagent-control/src/list-agents.ts',
      send_message: 'packages/subagent/tool-subagent-control/src/index.ts',
      wait_agent: 'packages/subagent/tool-subagent-control/src/wait-agent.ts',
    })
  })

  it('harvests search tools without depending on the generator process PATH', async () => {
    const oldPath = process.env.PATH
    try {
      process.env.PATH = ''
      const catalog = await collectToolCatalog()
      const search = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-fs-search')
      expect(search?.schemas.map(s => s.name).sort()).toEqual(['glob', 'grep'])
    } finally {
      if (oldPath === undefined) delete process.env.PATH
      else process.env.PATH = oldPath
    }
  })

  it('records real sources, requirements and default-off choices for newly harvested consumers', async () => {
    const catalog = await collectToolCatalog()
    const document = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-document')
    expect(document?.sources).toEqual({
      document_convert: 'packages/document/tool-document/src/index.ts',
      document_recalculate: 'packages/document/tool-document/src/index.ts',
      document_render: 'packages/document/tool-document/src/index.ts',
    })
    expect(document?.requires).toEqual(expect.arrayContaining(['ctx.tools', 'ctx.fs', 'ctx.workingDirectory', 'ctx.agents']))
    expect(document?.note).toMatch(/absent until.*activates/)
    expect(document?.schemas.find(schema => schema.name === 'document_convert')?.parameters)
      .toHaveProperty('properties.format.enum', ['pdf', 'docx', 'odt', 'txt', 'xlsx', 'ods', 'csv', 'pptx', 'odp'])
    expect(document?.writes).toContain('Office kit private temporary output files')

    const environment = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-experimental-tool-environment')
    expect(environment?.sources).toEqual({ change_host: 'packages/experimental/tool-environment/src/index.ts' })
    expect(environment?.requires).toEqual(expect.arrayContaining(['ctx.environments', 'ctx.executionWorlds', 'ctx.sandboxPolicy']))
    expect(environment?.writes).toContain('plugin:tool-environment/selection')
    expect(environment?.note).toMatch(/allowHostSwitch defaults to false/)

    const control = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-session-control')
    expect(control?.sources).toEqual({ session_send_message: 'packages/session/tool-session-control/src/index.ts' })
    expect(control?.requires).toEqual(expect.arrayContaining(['ctx.sessionController', 'ctx.workspaceRegistry']))
    expect(control?.note).toMatch(/Opt-in and disabled/)
    const list = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-session-list')
    expect(list?.sources).toEqual({
      list_session: 'packages/session-query/tool-session-list/src/index.ts',
      list_workspace: 'packages/session-query/tool-session-list/src/index.ts',
    })
    expect(list?.requires).toEqual(expect.arrayContaining(['ctx.sessions', 'ctx.sessionQuery', 'ctx.sessionProjections']))
    expect(list?.writes).toEqual(['tool/call', 'tool/result'])
    expect(list?.note).toMatch(/Opt-in and absent from default profiles/)

    const external = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-experimental-tool-subagent-oar')
    expect(external?.sources).toEqual({ subagent_oar: 'packages/experimental/tool-subagent-oar/src/index.ts' })
    expect(external?.schemas[0]?.parameters).toHaveProperty('properties.runtime.enum', ['catalog'])
    expect(external?.schemas[0]?.parameters.required).toEqual(['runtime', 'description', 'prompt'])
    expect(external?.requires).toContain('ctx.subagents')
    expect(external?.note).toMatch(/without mounting or starting OAR/)
  })

  it('harvests every mandatory World consumer without dropping their original schemas', async () => {
    const catalog = await collectToolCatalog()
    for (const [pkg, names] of [
      ['@deepseek-ai/dsh-tool-bash', ['bash']],
      ['@deepseek-ai/dsh-tool-pwsh', ['pwsh']],
      ['@deepseek-ai/dsh-tool-fs', ['edit', 'notebook_edit', 'notebook_read', 'read', 'read_image', 'write']],
    ] as const) {
      const entry = catalog.find(candidate => candidate.pkg === pkg)
      expect(entry?.requires).toContain('ctx.executionWorlds')
      expect(entry?.schemas.map(schema => schema.name)).toEqual(names)
    }
  })

  it('boots both registry adapters but renders run_code only under its actual declaring owner', async () => {
    const catalog = await collectToolCatalog()
    const native = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-registry-native')
    expect(native?.schemas).toEqual([])
    expect(native?.registryAdapter).toEqual({
      source: 'packages/core/tool-registry-native/src/index.ts', mode: 'native', schemaOwners: {},
    })
    const ptc = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-registry-ptc')
    expect(ptc?.registryAdapter).toEqual({
      source: 'packages/core/tool-registry-ptc/src/index.ts', mode: 'ptc', schemaOwners: { run_code: '@deepseek-ai/dsh-tools' },
    })
    expect(ptc?.sources).toEqual({ run_code: 'packages/core/tools/src/ptc.ts' })
    expect(ptc?.schemas.map(schema => schema.name)).toEqual(['run_code'])
    expect(render(catalog).match(/### `run_code`/g)).toHaveLength(1)
    const team = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-experimental-tool-agent-team')
    expect(team?.sources.wait_agent).toBe('packages/subagent/tool-subagent-control/src/wait-agent.ts')
    expect(team?.sources.spawn_teammate).toBe('packages/team/tool-agent-team/src/index.ts')
  })

  it('keeps simultaneous harvests independent through activation, adapter selection and disposal', async () => {
    const [first, second] = await Promise.all([collectToolCatalog(), collectToolCatalog()])
    expect(first).toEqual(second)
    for (const pkg of ['@deepseek-ai/dsh-tool-document', '@deepseek-ai/dsh-tool-registry-ptc']) {
      const firstEntry = first.find(entry => entry.pkg === pkg)!
      const secondEntry = second.find(entry => entry.pkg === pkg)!
      expect(firstEntry.schemas).not.toBe(secondEntry.schemas)
      expect(firstEntry.schemas[0]?.parameters).not.toBe(secondEntry.schemas[0]?.parameters)
      firstEntry.schemas.splice(0)
      expect(secondEntry.schemas.length).toBeGreaterThan(0)
    }
  })

  it('records the shipped `subagent_fork` alias in a note (config-driven tool name)', async () => {
    // `tool-subagent`'s registered name is the load-time `toolName` config, so the shipped
    // agents surface this one package as both `subagent` and `subagent_fork`.
    const catalog = await collectToolCatalog()
    const subagent = catalog.find(entry => entry.pkg === '@deepseek-ai/dsh-tool-subagent')
    expect(subagent?.schemas.map(s => s.name)).toEqual(['list_subagent_models', 'subagent'])
    expect(subagent?.note).toMatch(/subagent_fork/)
  })
})

describe('gen-tool-catalog assertManifestComplete', () => {
  it('passes when the manifest lists every on-disk tool package (the default)', () => {
    expect(() => { assertManifestComplete() }).not.toThrow()
  })

  it('throws, naming the omitted package, when a tool package is missing from the manifest', () => {
    // An empty manifest scanned against the real tree: every `tool-*` package
    // is unlisted, so the guard must fire and name them.
    expect(() => { assertManifestComplete([]) }).toThrow(/not in the boot manifest/)
    expect(() => { assertManifestComplete([]) }).toThrow(/tool-bash/)
  })
})

describe('gen-tool-catalog assertToolsHarvested', () => {
  const entry: ToolPackage = {
    pkg: '@deepseek-ai/dsh-tool-demo',
    dir: 'tool-demo',
    source: 'packages/demo/tool-demo/src/index.ts',
    requires: ['ctx.tools', 'ctx.somethingUnmounted'],
    writes: ['tool/result'],
    mount: () => Promise.resolve(),
  }

  it('accepts a boot that registered at least one tool', () => {
    expect(() => { assertToolsHarvested(entry, 1) }).not.toThrow()
  })

  it('accepts an explicitly non-declaring native registry adapter after its boot observes no schemas', () => {
    const adapter: ToolPackage = {
      ...entry,
      registryAdapter: {
        source: 'packages/core/tool-registry-native/src/index.ts',
        mode: 'native',
        schemaOwners: {},
      },
    }
    expect(() => { assertToolsHarvested(adapter, 0) }).not.toThrow()
  })

  it('rejects schemas newly declared by an adapter instead of silently classifying them as non-tools', () => {
    const adapter: ToolPackage = {
      ...entry,
      registryAdapter: {
        source: 'packages/core/tool-registry-ptc/src/index.ts',
        mode: 'ptc',
        schemaOwners: { run_code: '@deepseek-ai/dsh-tools' },
      },
    }
    expect(() => { assertToolsHarvested(adapter, 2) }).toThrow(/registry adapter/)
  })

  it('throws, naming the package and its requirements, when a boot registers nothing', () => {
    // The failure this guards is silent by construction: the package is in the
    // manifest, its plugin merely stays PENDING on an unmounted service, and the
    // catalog would ship without its tools while every gate stays green.
    expect(() => { assertToolsHarvested(entry, 0) }).toThrow(/@deepseek-ai\/dsh-tool-demo booted without registering a single tool/)
    expect(() => { assertToolsHarvested(entry, 0) }).toThrow(/ctx.somethingUnmounted/)
  })
})

describe('gen-tool-catalog render', () => {
  const owner: ToolCatalog[number] = {
    pkg: '@deepseek-ai/dsh-tool-demo',
    sources: { demo: 'packages/demo/tool-demo/src/index.ts' },
    requires: ['ctx.tools'],
    writes: ['tool/result'],
    schemas: [{ name: 'demo', description: '', parameters: { type: 'object', properties: {} } }],
  }
  const adapter: ToolCatalog[number] = {
    pkg: '@deepseek-ai/dsh-tool-registry-demo',
    sources: owner.sources,
    requires: ['ctx.tools'],
    writes: ['root selection'],
    schemas: owner.schemas,
    registryAdapter: {
      source: 'packages/demo/tool-registry-demo/src/index.ts',
      mode: 'ptc',
      schemaOwners: { demo: owner.pkg },
    },
  }

  it('renders registry adapters separately without claiming ownership or duplicating tool schemas', () => {
    const md = render([owner, adapter])
    expect(md).toContain('## Registry Adapters')
    expect(md).toContain('| `@deepseek-ai/dsh-tool-registry-demo` | `ptc` | `demo`')
    expect(md).toContain('declared by [`@deepseek-ai/dsh-tool-demo`]')
    expect(md).toContain('packages/demo/tool-registry-demo/src/index.ts')
    expect(md.match(/### `demo`/g)).toHaveLength(1)
  })

  it('rejects an adapter observation whose declaring package was not collected', () => {
    expect(() => render([adapter])).toThrow(/declaring package/)
  })

  it('rejects an adapter observation with changed parameters instead of copying the owner schema', () => {
    const changed: ToolCatalog[number] = {
      ...adapter,
      schemas: [{
        name: 'demo', description: '', parameters: { type: 'object', properties: { extra: { type: 'string' } } },
      }],
    }
    expect(() => render([owner, changed])).toThrow(/differs from/)
  })

  it('rejects a source link that attributes a selected transport to its adapter', () => {
    expect(() => render([owner, { ...adapter, sources: { demo: 'packages/demo/tool-registry-demo/src/index.ts' } }]))
      .toThrow(/source/)
  })

  it('rejects an adapter that observes no transport when its owner mapping requires one', () => {
    expect(() => render([owner, { ...adapter, schemas: [] }])).toThrow(/registry adapter/)
  })

  it('emits a package heading, a tool heading, and a json schema fence', () => {
    const catalog: ToolCatalog = [
      {
        pkg: '@deepseek-ai/dsh-tool-demo',
        sources: { demo: 'packages/demo/tool-demo/src/index.ts' },
        requires: ['ctx.tools'],
        writes: ['tool/result'],
        schemas: [{ name: 'demo', description: 'A demo tool.', parameters: { type: 'object', properties: {} } }],
      },
    ]
    const md = render(catalog)
    expect(md).toContain('| `@deepseek-ai/dsh-tool-demo` | `demo` | `ctx.tools` | `tool/result` |')
    expect(md).toContain('## `@deepseek-ai/dsh-tool-demo`')
    expect(md).toContain('### `demo`')
    expect(md).toContain('A demo tool.')
    expect(md).toContain('```json')
    expect(md).toContain('Source: [`packages/demo/tool-demo/src/index.ts`]')
  })
})
