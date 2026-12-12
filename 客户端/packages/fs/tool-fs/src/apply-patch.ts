/** Selectable multi-file patch editor using the existing provider, policy, and tool executor. */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { executePatch } from './patch/index.ts'
import { patchOutputSchema, patchToolValue, renderPatch, patchPresentationMeta } from './apply-patch-output.ts'
import { presentPatchCall, presentPatchResult } from './apply-patch-presentation.ts'
import { sessionFiles } from './session-cwd.ts'
import type { FsSandboxController } from './sandbox.ts'

/** Register the selected patch editor with scope-aware guidance.
 * @param ctx - tools, provider, prompt, and observation owner.
 * @param sandbox - per-call sandbox policy and denial mapper.
 */
export function applyApplyPatchTool(ctx: Context, sandbox: FsSandboxController): void {
  ctx.systemPrompt.section({
    name: 'tool:apply_patch', order: ctx.systemPrompt.getSectionOrder('TOOL_EDIT'),
    text: ({ scope }) => ctx.tools.get('apply_patch', scope) === undefined ? ''
      : 'Read existing files before applying a patch. Give each hunk enough context to match the current file. '
        + 'The whole patch is checked before changing files. Once applying starts, operations run in order, '
        + 'stop at the first failure, and are not rolled back. Re-read affected files before retrying a stopped patch.',
  })
  ctx.tools.register(defineTool({
    name: 'apply_patch', deniedWith: ['edit', 'write'],
    description: 'Create, update, delete, or move UTF-8 text files with one Codex-style patch.',
    parameters: {
      input: { type: 'string', required: true, description: 'Start with *** Begin Patch and end with *** End Patch. '
        + 'Use *** Add File: path with + lines; *** Update File: path, optionally followed by *** Move to: path, '
        + 'with @@ or @@ context and space-prefixed context, + added, or - removed lines. '
        + '*** End of File anchors the last hunk to the file end. Use *** Delete File: path to delete. '
        + 'Paths are relative to the Session working directory.' },
      ...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {},
    },
    output: { schema: patchOutputSchema, render: (_args, value) => [{ type: 'text', text: renderPatch(value) }],
      presentationMeta: (_args, value) => patchPresentationMeta(value) },
    async execute(args, exec) {
      const files = await sessionFiles(ctx, exec)
      const policy = await sandbox.resolvePolicy('apply_patch', args, exec, files)
      return patchToolValue(await executePatch(ctx, files, sandbox, exec, { patch: args.input, policy }))
    },
    presentCall: args => presentPatchCall(args.input),
    presentResult: (_args, result) => presentPatchResult(result),
  }))
}
