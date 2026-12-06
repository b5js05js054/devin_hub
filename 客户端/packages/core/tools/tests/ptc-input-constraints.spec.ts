import { describe, expect, it } from 'vitest'
import { assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools/src/json-schema.ts'
import { renderToolsSdkPy } from '@deepseek-ai/dsh-tools/src/py-types.ts'
import { renderToolsSdk, type ToolSdkSchema } from '@deepseek-ai/dsh-tools/src/ts-types.ts'

const tool: ToolSdkSchema = {
  name: 'inspect',
  description: 'Inspect a named tool.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['operation'],
    properties: {
      operation: { type: 'string', enum: ['list', 'describe'] },
      names: {
        type: 'array', minItems: 1, maxItems: 26,
        items: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z_]+$' },
      },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  output: { type: 'boolean' },
}

describe('PTC tool input constraints', () => {
  it('shows argument names, types and requiredness in the TypeScript SDK', () => {
    expect(renderToolsSdk([tool])).toContain([
      '  inspect: {',
      '    operation: "list" | "describe";',
      '    names?: string[];',
      '    limit?: number;',
      '  };',
    ].join('\n'))
  })

  it('shows the same arguments in the Python SDK', () => {
    const text = renderToolsSdkPy([tool])
    expect(text).toContain('class InspectArgs(TypedDict):')
    expect(text).toContain('operation: Literal["list", "describe"]')
    expect(text).toContain('names: NotRequired[list[str]]')
    expect(text).toContain('limit: NotRequired[int]')
    expect(text).toContain('async def inspect(self, args: InspectArgs) -> bool:')
  })

  it.each([
    { type: 'string', maxItems: 2 },
    { type: 'array', minItems: -1 },
    { type: 'integer', maximum: '200' },
    { type: 'string', pattern: 3 },
    { type: 'object', additionalProperties: { type: 'string' } },
  ])('keeps unsupported or malformed fields opaque in both SDKs: %j', (field) => {
    const parameters = { type: 'object', properties: { field } }
    expect(renderToolsSdk([{ ...tool, parameters }])).toContain('inspect: unknown;')
    expect(renderToolsSdkPy([{ ...tool, parameters }])).toContain('args: Any) -> bool:')
  })

  it('keeps the enforced schema subset strict and preserves the advertised limits', () => {
    const original = structuredClone(tool.parameters)
    renderToolsSdk([tool])
    renderToolsSdkPy([tool])
    expect(tool.parameters).toEqual(original)
    expect(() => { assertSupportedJsonSchema(tool.parameters) }).toThrow(/maxItems is not a supported keyword/)
  })
})
