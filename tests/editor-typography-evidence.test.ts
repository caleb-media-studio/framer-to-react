import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyEditorTypography,EDITOR_TYPOGRAPHY,EDITOR_TYPOGRAPHY_FORMAT} from '../src/editor-typography-evidence.ts'
import type {ArchiveFiles,Manifest} from '../src/types.ts'

const manifest={pages:[{id:'pageA',path:'/',directory:'pages/_index',breakpoints:[]},{id:'pageB',path:'/docs',directory:'pages/docs',breakpoints:[]}]} as unknown as Manifest
const evidence=()=>({format:EDITOR_TYPOGRAPHY_FORMAT,projectId:'authorized-example-project',
 pages:[['pageA','/',2],['pageB','/docs',0]],
 styleGroups:[[['12px','1.4em',null,500,'Geist',null,null,null,'p'],'textAAA1;textBBB2']]})
const generated=():ArchiveFiles=>({
 'preview/src/main.tsx':"import './styles.css'\n",
 'preview/src/pages/_index/Component.tsx':'<p data-f2a-node="textAAA1">Hello</p>',
 'preview/src/pages/docs/Component.tsx':'<p data-f2a-node="otherDDD">Docs</p>',
})
const wrap=(e:unknown):ArchiveFiles=>({[EDITOR_TYPOGRAPHY]:JSON.stringify(e)})

test('verified typography applies exact editor size to matching React node only',()=>{
 const input=wrap(evidence()),before=input[EDITOR_TYPOGRAPHY],files=generated()
 const report=applyEditorTypography(input,files,manifest)
 assert.equal(report?.matchedGeneratedTextNodes,1)
 assert.equal(report?.unmatchedEditorTextNodes,1)
 assert.equal(input[EDITOR_TYPOGRAPHY],before)
 const css=String(files['preview/src/framer-editor-typography.css'])
 assert.match(css,/\[data-f2a-node="textAAA1"\]/)
 assert.match(css,/font-size:12px !important/)
 assert.match(css,/line-height:1.4em !important/)
 assert.doesNotMatch(css,/textBBB2/)
 assert.match(String(files['preview/src/main.tsx']),/framer-editor-typography\.css/)
 assert.equal(JSON.parse(String(files['preview/editor-typography-report.json'])).pages,2)
})
test('normal archive remains unchanged with no editor evidence',()=>{
 const files=generated()
 assert.equal(applyEditorTypography({},files,manifest),null)
 assert.equal(files['preview/src/framer-editor-typography.css'],undefined)
})
test('rejects evidence from unrelated Framer project page identities',()=>{
 const e=evidence()
 e.pages[1][1]='/wrong'
 assert.throws(()=>applyEditorTypography(wrap(e),generated(),manifest),/page identity/)
})
test('rejects duplicate text identities instead of silently overwriting styles',()=>{
 const e=evidence()
 e.styleGroups.push([['14px',null,null,null,null,null,null,null,null],'textAAA1'])
 assert.throws(()=>applyEditorTypography(wrap(e),generated(),manifest),/duplicate/)
})
test('rejects malformed editor style groups and oversized evidence',()=>{
 const e=evidence()
 e.styleGroups=[[['12px'], 'textAAA1']]
 assert.throws(()=>applyEditorTypography(wrap(e),generated(),manifest),/Malformed/)
 assert.throws(()=>applyEditorTypography({[EDITOR_TYPOGRAPHY]:'x'.repeat(2_000_001)},generated(),manifest),/size/)
})
test('does not emit untrusted CSS declarations',()=>{
 const e=evidence()
 e.styleGroups=[[['12px;body{display:none}',null,null,500,'Geist',null,null,null,'p'],'textAAA1']]
 const files=generated()
 applyEditorTypography(wrap(e),files,manifest)
 assert.doesNotMatch(String(files['preview/src/framer-editor-typography.css']),/display:none/)
 assert.match(String(files['preview/src/framer-editor-typography.css']),/font-weight:500/)
})
