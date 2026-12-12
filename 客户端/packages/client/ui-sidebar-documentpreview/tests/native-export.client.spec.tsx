// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {NativeImageExport} from '../src/client/image/NativeImageExport.tsx'
import type {SessionId} from '@deepseek-ai/dsh-session/types'
afterEach(cleanup)
it('prepares an authorized external copy without replacing the image composer gesture',async()=>{
 const bytes=new Uint8Array([137,80,78,71,13,10,26,10])
 const start=vi.fn(()=>false),release=vi.fn()
 const prepare=vi.fn(async(source:{read:(signal:AbortSignal)=>Promise<Blob>},signal:AbortSignal)=>{
   const blob=await source.read(signal);expect(blob.size).toBe(8);return {start,release}
 })
 const controller=new AbortController()
 const view=render(<NativeImageExport file={{sessionId:'source' as SessionId,path:'photo.png'}} data={bytes} version='v1' mediaType='image/png'
   signal={controller.signal} prepare={prepare} read={async()=>({ok:true,value:{data:bytes,version:'v1',bytes:8,eof:true,offset:0,absolutePath:'/photo.png'}})}
   t={key=>key}/>)
 const button=screen.getByRole('button',{name:'dragOriginal'})
 await vi.waitFor(()=>{expect(button.draggable).toBe(true)})
 fireEvent.dragStart(button,{dataTransfer:{}})
 expect(start).toHaveBeenCalled()
 view.unmount();expect(release).toHaveBeenCalled()
})
