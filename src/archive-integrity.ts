import {isCaptureDocument} from './cjson.ts'
import type {ArchiveFiles} from './types.ts'

export type ArchiveDifferenceKind = 'missing'|'added'|'value'|'bytes'
export interface ArchiveDifference {
 member:string
 /** RFC 6901 JSON Pointer within the member, or empty for whole-member mismatch. */
 path:string
 kind:ArchiveDifferenceKind
 /** These fields are private inspection data: never include them in CI or public logs. */
 original:unknown
 decoded:unknown
}
const pointer=(p:string,key:string)=>p+'/'+key.replaceAll('~','~0').replaceAll('/','~1')
const different=(member:string,path:string,kind:ArchiveDifferenceKind,original:unknown,decoded:unknown):ArchiveDifference=>({member,path,kind,original,decoded})
function firstJSONDifference(member:string,path:string,a:unknown,b:unknown):ArchiveDifference|null {
 if(Object.is(a,b))return null
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return different(member,path,'value',a,b)
 if(Array.isArray(a)&&Array.isArray(b)){
  for(let i=0;i<Math.max(a.length,b.length);i++){
   if(i>=a.length)return different(member,pointer(path,String(i)),'added',undefined,b[i])
   if(i>=b.length)return different(member,pointer(path,String(i)),'missing',a[i],undefined)
   const diff=firstJSONDifference(member,pointer(path,String(i)),a[i],b[i])
   if(diff)return diff
  }
  return null
 }
 const left=a as Record<string,unknown>,right=b as Record<string,unknown>
 for(const key of [...new Set([...Object.keys(left),...Object.keys(right)])].sort()){
  const p=pointer(path,key)
  if(!Object.hasOwn(left,key))return different(member,p,'added',undefined,right[key])
  if(!Object.hasOwn(right,key))return different(member,p,'missing',left[key],undefined)
  const diff=firstJSONDifference(member,p,left[key],right[key])
  if(diff)return diff
 }
 return null
}
const utf8=new TextEncoder()
const bytes=(v:string|Uint8Array)=>typeof v==='string'?utf8.encode(v):v
export async function sha256Member(v:string|Uint8Array):Promise<string>{
 const input=bytes(v)
 const safeBuffer=new Uint8Array(input.byteLength)
 safeBuffer.set(input)
 const digest=await crypto.subtle.digest('SHA-256',safeBuffer)
 return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('')
}
/** First stage-boundary mismatch, keeping source values private to caller. */
export async function firstArchiveDifference(original:Readonly<ArchiveFiles>,decoded:Readonly<ArchiveFiles>):Promise<ArchiveDifference|null>{
 for(const member of [...new Set([...Object.keys(original),...Object.keys(decoded)])].sort()){
  const hasOriginal=Object.hasOwn(original,member),hasDecoded=Object.hasOwn(decoded,member)
  if(!hasOriginal)return different(member,'','added',undefined,decoded[member])
  if(!hasDecoded)return different(member,'','missing',original[member],undefined)
  const a=original[member],b=decoded[member]
  if(isCaptureDocument(member)){
   if(typeof a!=='string'||typeof b!=='string')return different(member,'','value',typeof a,typeof b)
   const diff=firstJSONDifference(member,'',JSON.parse(a),JSON.parse(b))
   if(diff)return diff
  }else{
   const [before,after]=await Promise.all([sha256Member(a),sha256Member(b)])
   if(before!==after)return different(member,'','bytes',before,after)
  }
 }
 return null
}
/** Safe for diagnostics logs: member/path/kind only, no project content. */
export function publicArchiveDifference(difference:ArchiveDifference){
 return {stage:'cjson-decode',member:difference.member,path:difference.path,kind:difference.kind}
}
