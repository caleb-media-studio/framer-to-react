import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {strToU8,zipSync} from 'fflate'
import {packCaptureDocuments,unpackCaptureDocuments} from '../src/cjson.ts'
import {firstArchiveDifference,publicArchiveDifference} from '../src/archive-integrity.ts'
import type {ArchiveFiles} from '../src/types.ts'

test('CJSON round trip preserves JSON meaning and every non-JSON asset byte',async()=>{
 const before:ArchiveFiles={
  'manifest.json':'{"paths":[{"name":"a/b","count":-0},true,null],"__proto__":{"value":7},"unicode":"日 عرب 😊"}',
  'assets/original.svg':Uint8Array.of(255,254,60,0,115,0),
  'library/code/raw.tsx':'export const example="unchanged";',
 }
 const packed=await packCaptureDocuments(before)
 const decoded=await unpackCaptureDocuments(packed)
 assert.equal(await firstArchiveDifference(before,decoded),null)
 assert.equal((decoded['assets/original.svg'] as Uint8Array)[0],255)
})
test('reports the first missing source JSON path without leaking its value in public diagnostics',async()=>{
 const before:ArchiveFiles={'manifest.json':'{"config":{"a":1,"b":99}}','assets/pic.png':Uint8Array.of(1,2,3)}
 const after:ArchiveFiles={'manifest.json':'{"config":{"a":1}}','assets/pic.png':Uint8Array.of(1,2,3)}
 const diff=await firstArchiveDifference(before,after)
 assert.equal(diff?.member,'manifest.json')
 assert.equal(diff?.path,'/config/b')
 assert.equal(diff?.kind,'missing')
 assert.deepEqual(publicArchiveDifference(diff!),{stage:'cjson-decode',member:'manifest.json',path:'/config/b',kind:'missing'})
 assert.ok(!JSON.stringify(publicArchiveDifference(diff!)).includes('99'))
})
test('reports binary asset corruption using source and destination hashes',async()=>{
 const before:ArchiveFiles={'assets/icon.svg':Uint8Array.of(0,1,255)}
 const after:ArchiveFiles={'assets/icon.svg':Uint8Array.of(0,1,254)}
 const diff=await firstArchiveDifference(before,after)
 assert.equal(diff?.kind,'bytes')
 assert.notEqual(diff?.original,diff?.decoded)
})
test('CLI pack and unpack do not silently drop preview or nested dependency source members',()=>{
 const dir=mkdtempSync(join(tmpdir(),'framer-integrity-'))
 try{
  const original={
   'manifest.json':strToU8('{"format":"framer-to-agent/selection-export-v6"}'),
   'preview/example.md':strToU8('keep preview'),
   'library/code/node_modules/plugin/index.ts':strToU8('export default 1'),
   'assets/original.svg':new Uint8Array(Buffer.from('\\uFEFF<svg xmlns="http://www.w3.org/2000/svg"/>','utf16le')),
  }
  const src=join(dir,'src.zip'),packed=join(dir,'packed.zip'),dst=join(dir,'decoded')
  writeFileSync(src,zipSync(original))
  for(const [mode,input,output] of [['pack',src,packed],['unpack',packed,dst]])execFileSync(process.execPath,['scripts/cli.ts',mode,input,'--out',output],{stdio:'pipe'})
  for(const [name,bytes] of Object.entries(original))assert.deepEqual(new Uint8Array(readFileSync(join(dst,name))),bytes)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
