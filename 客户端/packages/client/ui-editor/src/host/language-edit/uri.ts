import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceRoot } from '../access.ts'

/** Decode only descendants of the provider's workspace URI, without host-platform URI assumptions. */
export function workspaceUriPath(ctx: Context, root: WorkspaceRoot, uri: string): string | undefined {
  let candidate: URL
  try { candidate = new URL(uri) } catch { return undefined }
  const base = new URL(ctx.fs.fileUrl(root.target))
  if (candidate.protocol !== 'file:' || candidate.hostname !== base.hostname || candidate.search !== '' || candidate.hash !== '') return undefined
  const prefix = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`
  if (!candidate.pathname.startsWith(prefix)) return undefined
  try {
    const path = candidate.pathname.slice(prefix.length).split('/').map(decodeURIComponent)
    if (path.length === 0 || path.some(part => part === '' || part === '..' || part === '.' || /[/\\\0]/.test(part))) return undefined
    return path.join('/')
  } catch { return undefined }
}
