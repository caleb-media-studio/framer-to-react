import assert from 'node:assert/strict'
import test from 'node:test'
import {captureSelection} from '../src/exporter.ts'
import {capturePage,packagePage} from '../src/pages.ts'
import {collectAssetReferences,bundleAssets,exportProjectLibrary} from '../src/library.ts'
import type {SDKNode,SDKImageSource} from '../src/types.ts'

class Gradient {
 constructor(angle:number,stops:{position:number;color:string}[]){
  Object.defineProperty(this,'angle',{get:()=>angle,enumerable:false})
  Object.defineProperty(this,'stops',{get:()=>stops,enumerable:false})
 }
}
test('captures explicit nulls, variant metadata and nonenumerable SDK gradient getters',async()=>{
 const stops=[{position:0,color:'#fff'},{position:1,color:'#000'}]
 const node={id:'hover',type:'FrameNode',originalId:'original',isVariant:true,isPrimaryVariant:false,
  inheritsFromId:'base',gesture:'hover',layout:null,backgroundGradient:new Gradient(37,stops)}
 const snapshot=await captureSelection({getSelection:async()=>[node]},1)
 const a=snapshot.roots[0].attributes!
 assert.equal(a.inheritsFromId,'base')
 assert.equal(a.isPrimaryVariant,false)
 assert.equal(a.originalId,'original')
 assert.equal(a.gesture,'hover')
 assert.equal(a.layout,null)
 assert.ok(!Object.hasOwn(a,'link'))
 assert.equal(a.backgroundGradient.angle,37)
 assert.deepEqual(a.backgroundGradient.stops,stops)
 assert.equal(snapshot.truncated,false)
})
test('preserves deep descendants, breakpoint identity and deeply nested assets',async()=>{
 const url='https://framerusercontent.com/deep.png'
 let root:SDKNode={id:'leaf',type:'FrameNode',isBreakpoint:true,width:'375px',backgroundImage:{url}}
 const parents=45
 for(let i=0;i<parents;i++){const child=root;root={id:'parent-'+i,type:'FrameNode',getChildren:async()=>[child]}}
 const page={id:'p',path:'/',type:'web',node:root}
 const snapshot=await capturePage(page,parents+1)
 assert.equal(snapshot.nodeCount,parents+1)
 assert.equal(snapshot.truncated,false)
 const {record}=packagePage(page,snapshot,{rawOnly:true})
 assert.equal(record.breakpoints[0].id,'leaf')
 assert.deepEqual(collectAssetReferences([snapshot]).urls.map(ref=>ref.url),[url])
})
test('a broken child getter cannot prevent capturing its sibling',async()=>{
 const broken={id:'broken',get name():string{throw new Error('read error')}}
 const root={id:'r',getChildren:async()=>[broken,{id:'sibling',name:'Visible'}]}
 const snapshot=await captureSelection({getSelection:async()=>[root]})
 assert.ok(snapshot.roots[0].children!.some(n=>n.id==='sibling'))
 assert.ok(snapshot.warnings!.some(w=>w.includes('broken')&&w.includes('read error')))
})
test('separate component and vector definitions with colliding names keep their own archive files',async()=>{
 const components=['one','two'].map(id=>({id,name:'Shared',type:'ComponentNode',componentIdentifier:'local-module:canvasComponent/'+id+':default'}))
 const sets=['a','b'].map(id=>({id,name:'Icons',type:'VectorSetNode'}))
 const library=await exportProjectLibrary({getNodesWithType:async(kind:string)=>kind==='ComponentNode'?components:kind==='VectorSetNode'?sets:[]},{rawOnly:true})
 for(const [filename,ids] of [['components',['one','two']],['vector-sets',['a','b']]] as const){
  const rows=JSON.parse(String(library.files['library/'+filename+'.json'])) as {folder:string}[]
  assert.equal(new Set(rows.map(row=>row.folder)).size,2)
  assert.deepEqual(rows.map(row=>JSON.parse(String(library.files[row.folder+'/design.json'])).roots[0].id),ids)
 }
})
test('captures native SDK image bytes once, preserving original MIME without URL request',async()=>{
 let reads=0
 const url='https://framerusercontent.com/image'
 const image:SDKImageSource & {id:string}={id:'img',url,getData:async()=>{reads++;return {mimeType:'image/png',bytes:Uint8Array.of(9,8,7)}}}
 const images=new Map<string,SDKImageSource>()
 const snapshot=await captureSelection({getSelection:async()=>[{id:'one',controls:{image}},{id:'two',backgroundImage:image}]},10,images)
 const result=await bundleAssets(collectAssetReferences([snapshot]),async()=>{throw new Error('URL unavailable')},images)
 assert.equal(reads,1)
 assert.equal(result.manifest[0].mimeType,'image/png')
 assert.deepEqual(result.files[result.manifest[0].path!],Uint8Array.of(9,8,7))
})

test('preserves SDK-provided original bytes even if its URL is not a fetch-allowlisted host',async()=>{
 const url='https://cdn.example.test/asset.png'
 const references={urls:[{url,usedBy:['background']}],inlineSvg:[]}
 const image:SDKImageSource={url,getData:async()=>({bytes:Uint8Array.of(3,4,5),mimeType:'image/png'})}
 const result=await bundleAssets(references,async()=>{throw Error('Should never fetch URL')},new Map([[url,image]]))
 assert.equal(result.manifest[0].bundled,true)
 assert.deepEqual(result.files[result.manifest[0].path!],Uint8Array.of(3,4,5))
})
test('falls back to allowlisted Framer URL download and reports failed SDK data read',async()=>{
 const url='https://framerusercontent.com/capture.png'
 const references={urls:[{url,usedBy:['background']}],inlineSvg:[]}
 const image:SDKImageSource={url,getData:async()=>{throw Error('read permission')}}
 let fetches=0
 const result=await bundleAssets(references,async()=>{
  fetches++
  return {ok:true,status:200,arrayBuffer:async()=>Uint8Array.of(8,9).buffer,headers:{get:(key:string)=>key==='content-type'?'image/png':null}}
 },new Map([[url,image]]))
 assert.equal(fetches,1)
 assert.equal(result.manifest[0].bundled,true)
 assert.ok(result.warnings.some(w=>w.includes('Native Framer asset data unavailable')))
 assert.deepEqual(result.files[result.manifest[0].path!],Uint8Array.of(8,9))
})
