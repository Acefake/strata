import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {webcrypto} from 'node:crypto'

const source = readFileSync(new URL('../src-tauri/src/session_manager/muse_mcp/gemini_protocol.js',import.meta.url),'utf8')
const url='https://example.googleusercontent.com/media'
function frame(kind) {
  const c=['rc_one',['hello']]
  c[12]=[]
  if(kind==='image') c[12][7]=[[[[null,null,null,[null,null,null,url]]]]]
  if(kind==='video') c[12]=[{'60':[[[[[null,null,null,null,null,null,null,['thumb',url]]]]]]}]
  const body=[null,['c_one','r_one'],null,null,[c]]
  return ")]}'\n123\n"+JSON.stringify([['wrb.fr',null,JSON.stringify(body)]])
}
for(const kind of ['text','image','video']) test('protocol '+kind,async()=>{
  let count=0
  const run=runInNewContext('('+source+')',{window:{WIZ_global_data:{SNlM0e:'fixture',oPEP7c:'user@example.org'}},
    document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},URL,URLSearchParams,crypto:webcrypto,FormData,
    fetch:async()=>{count++;return new Response(frame(kind))}})
  const a={op:'protocol',kind,prompt:'test',fileCount:0}
  assert.equal(run('test',a).error,'session')
  run('test',{op:'bootstrap'})
  assert.equal(run('test',{...a,fileCount:1}).error,'upload')
  run('test',a)
  run('test',a)
  await new Promise(resolve=>setImmediate(resolve))
  const result=run('test',{op:'poll'})
  assert.equal(count,1)
  assert.equal(result.ready,true,JSON.stringify(result))
  assert.equal(kind==='text'?result.text:result.count,kind==='text'?'hello':1)
})

async function simulate(responses, kind='text') {
  const window={WIZ_global_data:{SNlM0e:'test',oPEP7c:'test@example.org'}}
  const calls=[]
  const run=runInNewContext('('+source+')',{window,document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},
    URL,URLSearchParams,crypto:webcrypto,FormData,setTimeout:fn=>fn(),
    fetch:async(path, options)=>{
      calls.push([path, options])
      const response=responses.shift()
      return typeof response==='string'?new Response(response):response
    }})
  run('job',{op:'bootstrap'})
  run('job',{op:'protocol',kind,prompt:'sample',fileCount:0})
  await new Promise(resolve=>setImmediate(resolve))
  return {result:run('job',{op:'poll'}),calls,run,window}
}

test('reject conflicting turns and lost sessions',async()=>{
  const {result,window,run}=await simulate([frame('text')+'\n'+frame('text').replace('r_one','r_other')])
  assert.equal(result.error,'session')
  window.WIZ_global_data.oPEP7c='new@example.org'
  assert.equal(run('job',{op:'poll'}).error,'session')
})

test('quota failure is not resubmitted',async()=>{
  const {result,calls}=await simulate([new Response('',{status:429})])
  assert.equal(result.error,'limit')
  assert.equal(calls.length,1)
})

test('video history uses original conversation and reply only',async()=>{
  const candidate=JSON.parse(JSON.parse(frame('video').split('\n').at(-1))[0][2])[4][0]
  const history=(id,choice=candidate)=>JSON.stringify([['wrb.fr','hNvQHb',JSON.stringify([[
    [['c_one',id],null,null,[[choice]]]
  ]])]])
  const other=['rc_other',...candidate.slice(1)]
  const {result,calls}=await simulate([frame('text').replace('hello','generating'),history('r_other'),history('r_one',other),history('r_one')],'video')
  assert.equal(result.count,1)
  assert.equal(calls.length,4)
  assert.equal(calls.filter(([url])=>url.includes('StreamGenerate')).length,1)
})

for (const switchAccount of [false,true]) test(switchAccount?'account change before dispatch does not submit':'a reference must finish uploading before submission',async()=>{
  const window={WIZ_global_data:{SNlM0e:'test',oPEP7c:'test@example.org'}}
  const calls=[]
  const run=runInNewContext('('+source+')',{window,document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},
    URL,URLSearchParams,crypto:webcrypto,FormData,File,atob,
    fetch:async(path,options)=>{
      calls.push([path,options])
      if (switchAccount) window.WIZ_global_data.oPEP7c='another@example.org'
      return new Response(calls.length===1?'uploaded-file':frame('image'))
    }})
  run('job',{op:'bootstrap'})
  run('job',{op:'chunk',data:'YWJj'})
  run('job',{op:'file',name:'sample.png',mime:'image/png'})
  run('job',{op:'protocol',kind:'image',prompt:'sample',fileCount:1})
  await new Promise(resolve=>setImmediate(resolve))
  if (switchAccount) {
    assert.equal(calls.length,1)
    assert.equal(run('job',{op:'poll'}).error,'preflight')
    return
  }
  assert.equal(calls.length,2)
  assert.equal(calls[0][1].body.get('file').size,3)
  const request=JSON.parse(JSON.parse(calls[1][1].body.get('f.req'))[1])
  assert.deepEqual(request[0][3],[[['uploaded-file'],'sample.png']])
  assert.equal(run('job',{op:'media',index:0}).url,url)
})
