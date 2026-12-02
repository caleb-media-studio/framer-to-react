import type {ArchiveFiles,Manifest} from './types.ts'

/** Source-authorized typography captured from the Framer editor tree.
 * This optional sidecar is archived as ordinary UTF-8 text beside CJSON.
 * It never changes the source capture documents or claims complete node coverage.
 */
export const EDITOR_TYPOGRAPHY='library/editor-typography.txt'
export const EDITOR_TYPOGRAPHY_FORMAT='framer-to-react/verified-typography-v1'

type Group=[(string|number|null)[],string]
interface Evidence{
 format:string
 projectId:string
 pages:[string,string,number][]
 styleGroups:Group[]
}
export interface TypographyReport {
 format:'framer-to-react/editor-typography-report-v1'
 projectId:string
 pages:number
 editorTextNodes:number
 matchedGeneratedTextNodes:number
 unmatchedEditorTextNodes:number
 cssRules:number
}

const cssValue=(v:unknown):string|undefined=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[;{}<>\\\r\n]/.test(v)?v:undefined
const cssFamily=(v:unknown):string|undefined=>{const s=cssValue(v);return s?JSON.stringify(s):undefined}
const idPattern=/^[A-Za-z0-9_-]{4,128}$/

/** Adds exact text styles only to compiler output nodes that retain the editor's IDs.
 * Rejects mismatched page identity and malformed evidence instead of guessing.
 */
export function applyEditorTypography(
 source:Readonly<ArchiveFiles>,
 generated:ArchiveFiles,
 manifest:Manifest,
):TypographyReport|null {
 const raw=source[EDITOR_TYPOGRAPHY]
 if(raw===undefined)return null
 if(typeof raw!=='string'||raw.length>2_000_000)throw Error('Invalid editor typography sidecar size')
 let e:Evidence
 try{e=JSON.parse(raw) as Evidence}catch{throw Error('Invalid editor typography sidecar JSON')}
 if(!e||e.format!==EDITOR_TYPOGRAPHY_FORMAT||typeof e.projectId!=='string'||!e.projectId
   ||!Array.isArray(e.pages)||!Array.isArray(e.styleGroups))throw Error('Invalid editor typography sidecar format')
 const expected=new Map((manifest.pages??[]).map(p=>[p.id??'',p.path]))
 if(e.pages.length!==expected.size)throw Error('Editor typography page count differs from capture')
 const seenPages=new Set<string>()
 for(const p of e.pages){
  if(!Array.isArray(p)||p.length!==3||typeof p[0]!=='string'||typeof p[1]!=='string'
    ||!Number.isSafeInteger(p[2])||p[2]<0||seenPages.has(p[0])||expected.get(p[0])!==p[1])
    throw Error('Editor typography page identity mismatch')
  seenPages.add(p[0])
 }
 const generatedIds=new Set<string>()
 for(const [path,content] of Object.entries(generated)){
  if(!path.startsWith('preview/src/')||!path.endsWith('.tsx')||typeof content!=='string')continue
  for(const match of content.matchAll(/data-f2a-node="([^"]+)"/g))generatedIds.add(match[1])
 }
 const used=new Set<string>()
 let matched=0,unmatched=0,cssRules=0
 const css:string[]=['/* Source-backed Framer typography. The original capture is not modified. */']
 for(const group of e.styleGroups){
  if(!Array.isArray(group)||group.length!==2||!Array.isArray(group[0])||group[0].length!==9||typeof group[1]!=='string')
   throw Error('Malformed editor typography group')
  const [size,lineHeight,spacing,weight,family,align,fontStyle,transform]=group[0]
  const declarations:string[]=[]
  const push=(name:string,val:unknown)=>{const s=cssValue(val);if(s)declarations.push(name+':'+s+' !important')}
  push('font-size',size);push('line-height',lineHeight);push('letter-spacing',spacing)
  if(typeof weight==='number'&&Number.isFinite(weight)&&weight>=1&&weight<=1000)
   declarations.push('font-weight:'+weight+' !important')
  const ff=cssFamily(family);if(ff)declarations.push('font-family:'+ff+' !important')
  push('text-align',align);push('font-style',fontStyle);push('text-transform',transform)
  const ids=group[1].split(';')
  if(ids.length>60_000)throw Error('Oversized editor typography group')
  const present:string[]=[]
  for(const id of ids){
   if(!idPattern.test(id)||used.has(id))throw Error('Invalid or duplicate editor typography node identity')
   used.add(id)
   if(generatedIds.has(id)){matched++;present.push(id)}else unmatched++
  }
  if(!declarations.length)continue
  for(let i=0;i<present.length;i+=50){
   const selector=present.slice(i,i+50).map(id=>'[data-f2a-node='+JSON.stringify(id)+']').join(',')
   css.push(selector+'{'+declarations.join(';')+'}')
   cssRules++
  }
 }
 if(!used.size)throw Error('Empty editor typography sidecar')
 const main=generated['preview/src/main.tsx']
 if(typeof main!=='string')throw Error('Missing generated React entrypoint')
 generated['preview/src/framer-editor-typography.css']=css.join('\n')+'\n'
 generated['preview/src/main.tsx']=main+"\nimport './framer-editor-typography.css'\n"
 const report:TypographyReport={format:'framer-to-react/editor-typography-report-v1',
  projectId:e.projectId,pages:e.pages.length,editorTextNodes:used.size,
  matchedGeneratedTextNodes:matched,unmatchedEditorTextNodes:unmatched,cssRules}
 generated['preview/editor-typography-report.json']=JSON.stringify(report,null,2)
 return report
}
