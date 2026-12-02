import {chromium} from '@playwright/test'
import {createServer} from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'

/** Browser runtime gate for real, private Framer exports. Never prints page contents. */
const [distArg,coverageArg,...flags]=process.argv.slice(2)
if(!distArg||!coverageArg)throw Error('Usage: node scripts/smoke-generated-routes.ts <dist> <source-coverage.json> [--max-routes=20] [--widths=1200,390] [--include-design-pages] [--show-paths]')
const dist=path.resolve(distArg)
const maxArg=flags.find(f=>f.startsWith('--max-routes='))
const maxRoutes=maxArg?Number(maxArg.split('=')[1]):Infinity
const widthArg=flags.find(f=>f.startsWith('--widths='))
const widths=(widthArg?widthArg.split('=')[1]:'1200,390').split(',').map(Number)
const showPaths=flags.includes('--show-paths')
const includeDesignPages=flags.includes('--include-design-pages')
if(!(maxRoutes>=1)||!widths.length||widths.some(w=>!Number.isSafeInteger(w)||w<250||w>4000))throw Error('Invalid route count or viewport widths')
const source=JSON.parse(await fs.readFile(path.resolve(coverageArg),'utf8')) as {routes?:{route?:string}[]}
const allRoutes=[...new Set((source.routes??[]).map(x=>x.route).filter((v):v is string=>typeof v==='string'&&v.startsWith('/')&&!v.startsWith('//')))]
// Framer design boards are authoring documents, not published site routes. Count them
// explicitly; --include-design-pages opts into experimental browser checks for them.
const designPageRoutes=allRoutes.filter(route=>route.startsWith('/_design-pages/'))
const candidates=includeDesignPages?allRoutes:allRoutes.filter(route=>!route.startsWith('/_design-pages/'))
if(!candidates.length)throw Error('No validated routes in source-coverage.json')
const routes=candidates.slice(0,maxRoutes)
const mime:Record<string,string>={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2'}
const server=createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url??'/','http://localhost').pathname
  let dest=path.resolve(dist,'.'+decodeURIComponent(pathname))
  if(dest!==dist&&!dest.startsWith(dist+path.sep)){res.writeHead(400).end();return}
  let buffer:Buffer
  try{buffer=await fs.readFile(dest)}
  catch{
   if(pathname.startsWith('/assets/')){res.writeHead(404).end();return}
   dest=path.join(dist,'index.html')
   buffer=await fs.readFile(dest)
  }
  res.writeHead(200,{'Content-Type':mime[path.extname(dest)]??'application/octet-stream'}).end(buffer)
 }catch{res.writeHead(500).end()}
})
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
const address=server.address()
if(!address||typeof address==='string')throw Error('Unable to bind smoke server')
const base='http://127.0.0.1:'+address.port
const browser=await chromium.launch()
type Failure={routeIndex:number;width:number;category:string;path?:string}
const failures:Failure[]=[]
let checks=0,rendered=0,brokenImages=0,exceptions=0
try{
 for(const width of widths){
  const page=await browser.newPage({viewport:{width,height:850}})
  for(const [routeIndex,route] of routes.entries()){
   const errors:string[]=[]
   const onError=(e:Error)=>errors.push(e.name)
   page.on('pageerror',onError)
   checks++
   try {
    const target=new URL(route,base)
    target.searchParams.set('fidelity','1')
    const response=await page.goto(target.href,{waitUntil:'domcontentloaded',timeout:20000})
    if(!response||response.status()>=400)throw Error('http-response')
    await page.locator('.exported-page').waitFor({timeout:10000})
    const metrics=await page.evaluate(()=>({nodes:document.querySelectorAll('[data-f2a-node]').length,brokenImages:[...document.images].filter(im=>im.complete&&im.naturalWidth===0).length}))
    if(metrics.nodes===0)failures.push({routeIndex,width,category:'empty-render',...(showPaths?{path:route}:{})})
    else rendered++
    if(metrics.brokenImages) {
     brokenImages+=metrics.brokenImages
     failures.push({routeIndex,width,category:'broken-image',...(showPaths?{path:route}:{})})
    }
    if(errors.length) {
     exceptions+=errors.length
     failures.push({routeIndex,width,category:'browser-exception',...(showPaths?{path:route}:{})})
    }
   }catch(e){
    failures.push({routeIndex,width,category: String(e).includes('Timeout')?'timeout':'route-load',...(showPaths?{path:route}:{})})
   }finally{page.off('pageerror',onError)}
  }
  await page.close()
 }
}finally{
 await browser.close()
 await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
}
const report={format:'framer-to-react/route-smoke-v1',routesAvailable:allRoutes.length,excludedDesignPages:includeDesignPages?0:designPageRoutes.length,routesTested:routes.length,widths,checks,rendered,exceptions,brokenImages,failureCount:failures.length,failures}
console.log(JSON.stringify(report,null,2))
if(failures.length)process.exitCode=1
