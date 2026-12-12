/** Model-facing, version-guarded edits to Jupyter notebooks. */
import type { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { remediateFsError } from './error.ts'
import { mutationResult } from './mutation-result.ts'
import { cellOperation, editNotebook } from './notebook.ts'
import { sessionFiles } from './session-cwd.ts'
import type { FsSandboxController } from './sandbox.ts'

/**
 * Register a notebook-cell mutation with the existing file edit policy.
 * @param ctx - context providing the tool registry, filesystem and observation events.
 * @param sandbox - sandbox policy and approval for the calling session.
 */
export function applyNotebookEditTool(ctx: Context, sandbox: FsSandboxController): void {
  ctx.tools.register(defineTool({
    name: 'notebook_edit',
    deniedWith: ['edit', 'write'],
    description: 'Edit one code or Markdown cell in a Jupyter v4 .ipynb file. Read the notebook first. Replacing code clears its outputs and execution count. Cells are never executed.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the existing .ipynb file.' },
      edit_mode: { type: 'string', required: true, enum: ['insert', 'replace', 'delete'], description: 'Operation on the selected cell or insertion position.' },
      cell_id: { type: 'string', description: 'Existing cell id. Supply exactly one of cell_id or cell_index. Insert places the new cell before this id.' },
      cell_index: { type: 'integer', description: 'Zero-based cell index. Insert at index 0 to prepend or at the cell count to append.' },
      cell_type: { type: 'string', enum: ['code', 'markdown'], description: 'Required for insert. Replace defaults to the existing type. Omit for delete.' },
      new_source: { type: 'string', description: 'Full cell source for insert or replace, including any newlines. An empty string creates an empty source. Omit for delete.' },
      ...sandbox.escalationModes.length > 0 ? sandbox.schemaFields() : {},
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          path: { type: 'string', required: true },
          cell_index: { type: 'integer', required: true },
          cell_id: { type: 'string', description: 'Id of the inserted, replaced, or deleted cell when present.' },
        },
      },
      render: (args, value) => [{ type: 'text', text: `${args.edit_mode} succeeded at cell index ${value.cell_index}${value.cell_id === undefined ? '' : ` (id ${value.cell_id})`} in ${value.path}.` }],
      presentationMeta: (_args, value) => value,
    },
    async execute(args, exec) {
      if (!args.file_path.toLowerCase().endsWith('.ipynb')) throw new ToolArgsError(['file_path must name a .ipynb file'])
      const operation = cellOperation(args)
      const files = await sessionFiles(ctx, exec)
      const { fs } = files
      const policy = await sandbox.resolvePolicy('notebook_edit', args, exec, files)
      const target = await fs.resolve(args.file_path, files.resolveOptions)
      try {
        const guard = await ctx.waterfall('fs/edit-intent', target, exec, () => undefined)
        const info = await fs.stat(target, exec.signal)
        if (guard && info?.version !== guard.version) {
          throw new FsError(`cannot edit "${target.displayPath}": file changed since it was read`, 'FS_STALE_VERSION')
        }
        if (!info) throw new FsError(`cannot edit "${target.displayPath}": not found`, 'FS_NOT_FOUND')
        if (info.type !== 'file') throw new FsError(`cannot edit "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
        const before = await fs.readText(target, exec.signal)
        const { text, ...cell } = editNotebook(before, args, operation)
        // Even a bare composition must not overwrite edits made after this internal read.
        const outcome = await fs.editText(
          target, { oldString: before, newString: text, replaceAll: false }, { version: info.version }, exec.signal, policy,
        )
        return mutationResult(ctx, fs, target, { version: outcome.version, ...cell }, exec)
      } catch (error) {
        throw remediateFsError(sandbox.mapError(error, policy), target.displayPath)
      }
    },
    presentCall: args => ({ card: 'generic', kind: 'edit', title: `Notebook ${args.edit_mode}: ${args.file_path}`, locations: [{ path: args.file_path }] }),
  }))
}
