import assert from 'node:assert/strict'
import test from 'node:test'
import ts from 'typescript'
import {generateBundle,expandCanvasTree} from '../src/generator.ts'
import {generatePreviewFiles} from '../src/preview.ts'
import type {DesignNode,Snapshot,ArchiveFiles} from '../src/types.ts'
import {requireText} from './fixture-utils.ts'

const frame=(id:string,children:DesignNode[]=[]):DesignNode=>({id,kind:'FrameNode',attributes:{layout:'stack'},children})
const snapshot=(root:DesignNode):Snapshot=>({pagePath:'/',roots:[root],selectedCount:1,nodeCount:1,warnings:[]})
function preview(root:DesignNode):ArchiveFiles {
  const d='pages/_index/breakpoints/1-Primary'
  const source:ArchiveFiles={[d+'/design.json']:JSON.stringify(snapshot(root)),['assets/manifest.json']:'{"assets":[]}'}
  return generatePreviewFiles([{path:'/',directory:'pages/_index',breakpoints:[{id:root.id,name:'Primary',width:1200,primary:true,directory:d}]}],source)
}
const output=(files:ArchiveFiles)=>requireText(files['preview/src/pages/_index/breakpoints/1200-0/Component.tsx'])

test('a fixed selection width survives preview generation without global important override',()=>{
 const files=preview({...frame('selected'),attributes:{width:'137px'}})
 assert.doesNotMatch(requireText(files['preview/src/styles.css']),/\.exported-page > \*\s*\{\s*width:/)
 assert.match(requireText(files['preview/src/pages/_index/breakpoints/1200-0/component.css']),/width: 137px/)
})
test('source layer IDs and text resembling generated style names are not rewritten',()=>{
 const value='f2a-abc-12'
 const files=preview({id:value,kind:'TextNode',text:value})
 assert.match(output(files),/data-f2a-node="f2a-abc-12"/)
 assert.match(output(files),/>\{"f2a-abc-12"\}</)
})
test('centered absolute layer remains absolute and retains positioned offsets',()=>{
 const child:DesignNode={...frame('child'),attributes:{position:'absolute',centerX:'50%',centerY:'25%'}}
 const {css,warnings}=generateBundle(snapshot(frame('parent',[child])))
 assert.match(css,/left: 50%/)
 assert.match(css,/top: 25%/)
 assert.ok(!warnings.some(w=>w.includes('not hydrated')))
})
test('component instances choose primary variant and retain placement constraints',()=>{
 const variant:DesignNode={...frame('default',[{id:'text',kind:'TextNode',text:'Primary'}]),attributes:{isPrimaryVariant:true,width:'220px'}}
 const definition:DesignNode={id:'card',kind:'ComponentNode',children:[frame('hover'),variant]}
 const instance:DesignNode={id:'i',kind:'ComponentInstanceNode',attributes:{componentIdentifier:'card',maxWidth:'90px',zIndex:4}}
 const {tsx,css}=generateBundle(snapshot(instance),{resolveCanvasComponent:()=>definition})
 assert.match(tsx,/Primary/)
 assert.match(css,/max-width: 90px/)
 assert.match(css,/z-index: 4/)
})
test('deeply nested instance expansion is based on instance nesting not DOM nesting',()=>{
 const instance:DesignNode={id:'i',kind:'ComponentInstanceNode',attributes:{componentIdentifier:'card'}}
 const definition:DesignNode={id:'C',kind:'ComponentNode',children:[frame('variant',[{id:'label',kind:'TextNode',text:'Deep child'}])]}
 let tree=instance
 for(let i=0;i<50;i++)tree=frame('wrapper-'+i,[tree])
 assert.match(generateBundle(snapshot(tree),{resolveCanvasComponent:()=>definition}).tsx,/Deep child/)
 assert.match(JSON.stringify(expandCanvasTree(tree,()=>definition)),/i::label/)
})
test('native SVG uses captured percent and numeric dimensions instead of an inline 24px fallback',()=>{
 const svg='<svg viewBox="0 0 10 10" fill="currentColor"><rect width="10" height="10"/></svg>'
 const {tsx,css}=generateBundle(snapshot({id:'mark',kind:'SVGNode',attributes:{width:'50%',height:16,svg}}))
 assert.match(css,/width: 50%/)
 assert.match(css,/height: 16px/)
 assert.doesNotMatch(tsx,/width: "24px"|height: "24px"/)
})
test('source attributes containing quotes and entities emit valid TSX without changing value',()=>{
 const label='Say "hello" &amp; wave'
 const {tsx}=generateBundle(snapshot({...frame('a'),attributes:{ariaLabel:label}}))
 const result=ts.transpileModule(tsx,{reportDiagnostics:true,fileName:'Component.tsx',compilerOptions:{jsx:ts.JsxEmit.ReactJSX}})
 assert.equal(result.diagnostics?.length,0)
 assert.ok(result.outputText.includes(JSON.stringify(label)))
})
