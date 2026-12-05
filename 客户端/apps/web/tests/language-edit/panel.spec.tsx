// @vitest-environment jsdom
/** The IDE language tab accepts an unsaved buffer and applies changes only after review. */
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { IdeEditRequest, IdeEditResult } from '../../../../packages/client/ui-editor/src/host/language-edit/types.ts'
import type {} from '../../../../packages/client/ui-editor/src/client/index.ts'
import { installIdeAuxiliary } from '../../../../packages/client/ui-editor/src/client/auxiliary/index.ts'
import { createIdeStore } from '../../../../packages/client/ui-editor/src/client/store.ts'

it.each([false, true])('reviews every edit then checks disk versions (conflict: %s)', async changed => {
  const id = 'edit-panel' as SessionId, path = '/w/a.ts', closed = '/w/b.ts'
  const rt = await SlotTestRuntime.create(); onTestFinished(() => rt.dispose())
  const locale = new LocaleRuntime(rt.ctx); locale.setLocale('en'); rt.ctx.provide('locale', locale); rt.slots.installLocale(locale)
  await rt.sessions.add({ id, summary: { cwd: '/w' } }); const session = rt.sessions.retainFor(rt.ctx, id)
  const store = createIdeStore().create(); store.actions.rooted('/w', id); store.actions.opened(path, 'a.ts')
  store.actions.fileRead({ path, name: 'a.ts', status: 'ready', baseline: 'disk', disk: 'disk', draft: '😀x', saving: false, version: 'v1', diskVersion: 'v1' })
  const revision = store.getSnapshot().files[path]!.editRevision!
  const range = {start:{line:0,character:2},end:{line:0,character:3}}
  const edit = vi.fn(async (_id: SessionId, request: IdeEditRequest): Promise<RemoteResult<IdeEditResult>> => {
    expect(request.documents).toEqual([{path, text:'😀x', version:'v1', revision}]); expect(request.operation).toEqual({ kind:'rename', newName:'value', position:range.start })
    return { ok: true, value: {
      documents: [{ path, text:'😀x', version:'v1', revision }, { path:closed, text:'😀y', version:'b1', revision:null }],
      choices: [{ title:'value', files: [
        {path, edits:[{start:2,end:3,newText:'value',range}]},
        {path:closed, edits:[{start:2,end:3,newText:'value',range}]},
      ] }], incomplete:false,
    } }
  })
  const stat = vi.fn(async (_scope: SessionId, file: string) => ({ok:true as const,value:{absolutePath:file,version:file === path ? 'v1' : changed ? 'b2' : 'b1'}}))
  rt.remote.provideNamespaces({ideLanguage:{edit},workspaceFiles:{stat},ideGit:{}})
  await rt.declare({'ide.workspace.auxiliary':{kind:'list',scope:'session'}})
  await rt.mount({inject:['slots','locale','remote.ideGit','remote.ideLanguage','remote.workspaceFiles'],apply:installIdeAuxiliary})
  rt.renderSlot('ide.workspace.auxiliary',{path,cursor:{line:1,column:3},dirty:true,openLocation:()=>{},languageEditor:{root:'/w',files:store.getSnapshot().files,
    selection:()=>undefined,apply:store.actions.languageEdited}},{session})
  fireEvent.click(screen.getByText('Language tools')); fireEvent.change(screen.getByRole('textbox',{name:'New symbol name'}),{target:{value:'value'}})
  fireEvent.click(screen.getByRole('button',{name:'Preview rename'})); const confirm = await screen.findByRole('button',{name:'Apply to drafts'})
  expect(screen.getByRole('heading', {name:path})).toBeTruthy()
  expect(screen.getByRole('heading', {name:closed})).toBeTruthy()
  expect(screen.getByText('x',{selector:'del'})).toBeTruthy(); expect(screen.getByText('y',{selector:'del'})).toBeTruthy()
  expect(screen.getAllByText('value',{selector:'ins'})).toHaveLength(2)
  expect(store.getSnapshot().files[closed]).toBeUndefined()
  expect(store.getSnapshot().files[path]!.draft).toBe('😀x'); expect(stat).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  if (changed) {
    expect((await screen.findByRole('alert')).textContent).toMatch(/document changed/i)
    expect(store.getSnapshot().files[path]!.draft).toBe('😀x')
    expect(store.getSnapshot().files[closed]).toBeUndefined()
  } else {
    await screen.findByText(/Changes applied to editor drafts/)
    expect(store.getSnapshot().files[path]!.draft).toBe('😀value')
    expect(store.getSnapshot().files[closed]).toMatchObject({draft:'😀value', disk:'😀y'})
  }
  expect(store.getSnapshot().files[path]!.disk).toBe('disk'); expect(stat).toHaveBeenCalledTimes(2)
})

it.each(['cursor', 'typing'] as const)('discards an in-flight completion after %s changes', async changed => {
  const id = 'moving-cursor' as SessionId, path = '/w/edit.ts'
  const rt = await SlotTestRuntime.create()
  onTestFinished(() => rt.dispose())
  const locale = new LocaleRuntime(rt.ctx)
  locale.setLocale('en'); rt.ctx.provide('locale', locale); rt.slots.installLocale(locale)
  await rt.sessions.add({ id, summary: { cwd: '/w' } })
  const session = rt.sessions.retainFor(rt.ctx, id)
  const store = createIdeStore().create()
  store.actions.rooted('/w', id); store.actions.opened(path, 'edit.ts')
  store.actions.fileRead({path,name:'edit.ts',status:'ready',disk:'ab',draft:'ab',baseline:'ab',diskVersion:'version',version:'version',saving:false})
  let signal: AbortSignal | undefined
  const reply = Promise.withResolvers<RemoteResult<IdeEditResult>>()
  const edit = (_id: SessionId, _req: IdeEditRequest, next: AbortSignal) => { signal = next; return reply.promise }
  rt.remote.provideNamespaces({ ideLanguage: {edit}, ideGit:{}, workspaceFiles:{} })
  await rt.declare({'ide.workspace.auxiliary':{kind:'list',scope:'session'}})
  await rt.mount({inject:['slots','locale','remote.ideGit','remote.ideLanguage','remote.workspaceFiles'],apply:installIdeAuxiliary})
  const owner = (column: number) => ({path, cursor:{line:1,column}, dirty:false, openLocation:()=>{},
    languageEditor:{root:'/w', files:store.getSnapshot().files, selection:()=>undefined, apply:store.actions.languageEdited}})
  const view = rt.renderSlot('ide.workspace.auxiliary', owner(1), {session})
  fireEvent.click(screen.getByText('Language tools')); fireEvent.click(screen.getByRole('button',{name:'Completions'}))
  expect(signal?.aborted).toBe(false)
  if (changed === 'typing') store.actions.edited(path, 'abc')
  view.update(owner(changed === 'cursor' ? 2 : 1))
  expect(signal?.aborted).toBe(true)
  await act(async () => { reply.resolve({ok:true,value:{documents:[],choices:[],incomplete:false}}) })
  expect(screen.queryByText('No applicable edits at this position.')).toBeNull()
})
