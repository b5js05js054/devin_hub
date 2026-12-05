/** Construct a selected index tree without touching the user's real index or reading worktree bytes. */
import { blocked, records, type Run } from './repository.ts'

interface Change { path: string; value: string | null }

async function writeTree(run: Run, base: string | null, changes: readonly Change[]): Promise<string | null> {
  const entries = new Map<string, string>()
  if (base) {
    for (const row of records((await run(['ls-tree', '-z', base])).stdout)) {
      const tab = row.indexOf('\t')
      entries.set(row.slice(tab + 1), row.slice(0, tab))
    }
  }
  const directories = new Map<string, Change[]>()
  for (const change of changes) {
    const slash = change.path.indexOf('/')
    if (slash === -1) {
      if (entries.get(change.path)?.startsWith('040000 ')) blocked('unsupported-file')
      if (change.value) entries.set(change.path, change.value)
      else entries.delete(change.path)
      continue
    }
    const name = change.path.slice(0, slash)
    const children = directories.get(name) ?? []
    children.push({ path: change.path.slice(slash + 1), value: change.value })
    directories.set(name, children)
  }
  for (const [name, children] of directories) {
    const original = entries.get(name)
    if (original && !original.startsWith('040000 tree ')) blocked('unsupported-file')
    const oid = await writeTree(run, original?.slice(12) ?? null, children)
    if (oid) entries.set(name, '040000 tree ' + oid)
    else entries.delete(name)
  }
  if (!entries.size) return null
  const input = [...entries].map(([name, entry]) => entry + '\t' + name + '\0').join('')
  return (await run(['mktree', '-z'], [0], input, true)).stdout.trim()
}

/** Publish only the selected index blobs with an expected-old-value ref transaction. */
export async function commitSelected(run: Run, branch: string, head: string | null, index: readonly string[], paths: readonly string[], message: string): Promise<string> {
  const entries = new Map<string, string>()
  for (const row of index) {
    const tab = row.indexOf('\t')
    const [, mode, oid] = row.slice(0, tab).split(' ')
    entries.set(row.slice(tab + 1), mode + ' blob ' + oid)
  }
  const changes = paths.map(path => ({ path, value: entries.get(path) ?? null }))
  const tree = await writeTree(run, head, changes) ?? (await run(['mktree'], [0], '', true)).stdout.trim()
  const commit = (await run(['-c', 'user.useConfigOnly=true', 'commit-tree', '--no-gpg-sign', tree, ...(head ? ['-p', head] : []), '-F', '-'], [0], message, true)).stdout.trim()
  const ref = 'refs/heads/' + branch
  if ((await run(['symbolic-ref', '--quiet', 'HEAD'], [0, 1])).stdout.trimEnd() !== ref) blocked('changed-branch')
  await run(['update-ref', '--no-deref', '--stdin', '-m', 'IDE reviewed commit'], [0],
    (head ? 'update ' + ref + ' ' + commit + ' ' + head : 'create ' + ref + ' ' + commit) + '\n', true)
  return commit
}
