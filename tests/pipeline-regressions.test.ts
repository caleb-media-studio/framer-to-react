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

test('generated code component controls preserve extra source keys without fresh JSX prop excess-property checks',()=>{
 const captured:DesignNode={id:'code',kind:'ComponentInstanceNode',attributes:{componentIdentifier:'codeFile/example:default',controls:{
  points:[{id:'source-row-1',date:'2026-08-03',value:1400,comparison:980}],
  title:'Revenue'
 }}}
 const {tsx}=generateBundle(snapshot(captured),{resolveCodeComponent:()=>({exportName:'default',importPath:'./Chart'})})
 assert.match(tsx,/const sourceControls = /)
 assert.match(tsx,/return <FTA_Code_\d+ \{\.\.\.sourceControls\} \/>/)
 assert.match(tsx,/source-row-1/)
 assert.doesNotMatch(tsx,/<FTA_Code_\d+ \{\.\.\.\{\"points\"/)
 const parsed=ts.transpileModule(tsx,{reportDiagnostics:true,fileName:'Component.tsx',compilerOptions:{jsx:ts.JsxEmit.ReactJSX}})
 assert.equal(parsed.diagnostics?.length,0)
})
test('original Framer code typecheck compatibility is explicit and preserves source file bytes',()=>{
 const root=frame('page')
 const dir='pages/_index/breakpoints/1-Primary'
 const original='export default function Chart(props: {points: unknown[]}) { return <div>{props.points.map(p=>String(p))}</div> }'
 const files=generatePreviewFiles([{path:'/',directory:'pages/_index',breakpoints:[{id:root.id,name:'Primary',width:1200,primary:true,directory:dir}]}],{
  [dir+'/design.json']:JSON.stringify(snapshot(root)),
  'assets/manifest.json':'{"assets":[]}',
  'library/code-files.json':JSON.stringify([{id:'codeFile/chart',exportPath:'library/code/Chart.tsx',exports:['default']}]),
  'library/code/Chart.tsx':original
 })
 const config=JSON.parse(requireText(files['preview/tsconfig.json']))
 const policy=JSON.parse(requireText(files['preview/typecheck-policy.json']))
 assert.equal(config.compilerOptions.strict,true)
 assert.equal(config.compilerOptions.noImplicitAny,false)
 assert.equal(policy.originalCodeFiles,1)
 assert.equal(requireText(files['preview/src/components/code/Chart.tsx']),original)
 const withoutCode=preview(root)
 assert.equal(JSON.parse(requireText(withoutCode['preview/tsconfig.json'])).compilerOptions.noImplicitAny,undefined)
})

test('captured code controls typecheck against real literal-union and mutable-array component props',()=>{
 const captured:DesignNode={id:'chart',kind:'ComponentInstanceNode',attributes:{componentIdentifier:'codeFile/example:default',controls:{
  previewState:'one',
  points:[{id:'source-row-1',date:'2026-08-03',value:1400}]
 }}}
 const {tsx}=generateBundle(snapshot(captured),{resolveCodeComponent:()=>({exportName:'default',importPath:'./Chart'})})
 const expression=tsx.match(/const sourceControls = ([\s\S]*?); return <FTA_Code_\d+/)?.[1]
 assert.ok(expression,'Generated JSX must bind captured controls in a typed local variable')
 const programText=`type Point={date:string;value:number};
 type Props={previewState:"multiple"|"empty"|"one";points:Point[]};
 declare function accept(props:Props):void;
 const sourceControls=${expression};
 accept(sourceControls);`
 const file=ts.createSourceFile('source-controls.ts',programText,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TS)
 const host=ts.createCompilerHost({strict:true,noEmit:true,target:ts.ScriptTarget.ES2022,skipLibCheck:true})
 const originalGet=host.getSourceFile.bind(host)
 host.getSourceFile=(name,languageVersion,onError,shouldCreateNewSourceFile)=>name==='source-controls.ts'?file:originalGet(name,languageVersion,onError,shouldCreateNewSourceFile)
 const typed=ts.createProgram(['source-controls.ts'],{strict:true,noEmit:true,target:ts.ScriptTarget.ES2022,skipLibCheck:true},host)
 const diagnostics=ts.getPreEmitDiagnostics(typed)
 assert.deepEqual(diagnostics.map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')),[])
 assert.match(expression,/"source-row-1" as const/)
 assert.doesNotMatch(expression,/\] as const/)
})
