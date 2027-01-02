import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {webcrypto} from 'node:crypto'

const source = readFileSync(new URL('../src-tauri/src/session_manager/muse_mcp/gemini_protocol.js',import.meta.url),'utf8')
const url='https://example.googleusercontent.com/media'
function frame(kind,text='hello') {
  const c=['rc_one',[text]]
  c[12]=[]
  if(kind==='image') c[12][7]=[[[[null,null,null,[null,null,null,url]]]]]
  if(kind==='video') c[12]=[{'60':[[[[[null,null,null,null,null,null,null,['thumb',url]]]]]]}]
  const body=[null,['c_one','r_one'],null,null,[c]]
  return ")]}'\n123\n"+JSON.stringify([['wrb.fr',null,JSON.stringify(body)]])
}
for(const kind of ['text','image','video']) test('protocol '+kind,async()=>{
  let count=0
  const run=runInNewContext('('+source+')',{TextDecoder,window:{WIZ_global_data:{SNlM0e:'fixture',oPEP7c:'user@example.org'}},
    document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},URL,URLSearchParams,crypto:webcrypto,FormData,
    fetch:async()=>{count++;return new Response(frame(kind))}})
  const a={op:'protocol',kind,prompt:'test',fileCount:0}
  assert.equal(run('test',a).error,'session')
  run('test',{op:'bootstrap'})
  assert.equal(run('test',{...a,fileCount:1}).error,'upload')
  assert.equal(run('test',{op:'started'}).started,false)
  run('test',a) // dropped callback
  assert.equal(run('test',{op:'started'}).started,true)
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
  const run=runInNewContext('('+source+')',{TextDecoder,window,document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},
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

test('direct chat keeps generated images and removes only Gemini placeholders',async()=>{
  const tag='<Image alt="雨夜街头" src="image_generation_content/5431761271345485897"/>'
  for (const caption of ['为你生成了插画：','']) {
    const response=frame('image',caption+tag)
    const {result,run}=await simulate([response])
    assert.equal(result.text,caption)
    assert.equal(result.count,1)
    assert.equal(run('job',{op:'media',index:0}).url,url)
  }
  const {result}=await simulate([frame('text').replace('hello','use &lt;Image&gt;')])
  assert.equal(result.text,'use &lt;Image&gt;')
})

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

test('direct chat waits for the matching image without resubmitting the prompt',async()=>{
  const tag='<Image src="image_generation_content/123"/>'
  const candidate=JSON.parse(JSON.parse(frame('image',tag).split('\n').at(-1))[0][2])[4][0]
  const history=id=>JSON.stringify([['wrb.fr','hNvQHb',JSON.stringify([[
    [['c_one',id],null,null,[[candidate]]]
  ]])]])
  const {result,calls}=await simulate([frame('text',tag),history('r_other'),history('r_one')])
  assert.equal(result.count,1)
  assert.equal(result.text,'')
  assert.equal(calls.length,3)
  assert.equal(calls.filter(([url])=>url.includes('StreamGenerate')).length,1)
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
  const run=runInNewContext('('+source+')',{TextDecoder,window,document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},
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

test('history throttling does not refund a submitted generation',async()=>{
  const {result,calls}=await simulate([frame('text','generating'),new Response('',{status:429})],'image')
  assert.equal(result.error,'poll_limit')
  assert.equal(calls.filter(([path])=>path.includes('StreamGenerate')).length,1)
})

test('history auth and verification errors stay distinct from pre-submit rejections',async()=>{
  for (const [status, expected] of [[401,'poll_auth'],[403,'poll_verify']]) {
    const {result,calls}=await simulate([frame('text','generating'),new Response('',{status})],'image')
    assert.equal(result.error,expected)
    assert.equal(calls.filter(([path])=>path.includes('StreamGenerate')).length,1)
  }
})

test('losing page config during poll returns poll_auth instead of clearing submission',async()=>{
  const window={WIZ_global_data:{SNlM0e:'test',oPEP7c:'test@example.org'}}
  const run=runInNewContext('('+source+')',{TextDecoder,window,document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},
    URL,URLSearchParams,crypto:webcrypto,FormData,fetch:()=>new Promise(()=>{})})
  run('job',{op:'bootstrap'})
  run('job',{op:'protocol',kind:'image',prompt:'sample',fileCount:0})
  delete window.WIZ_global_data
  assert.equal(run('job',{op:'poll'}).error,'poll_auth')
})

test('usage reads only time windows, without submitting a generation',async()=>{
  const calls=[]
  const body=[2,[[2400,0,1,[[1797602274]]],[20,0,6],[47091,0.02671357,2,[[1797843474]]]]]
  const run=runInNewContext('('+source+')',{TextDecoder,window:{WIZ_global_data:{SNlM0e:'test',oPEP7c:'account'}},
    document:{querySelector:()=>null}, location:{origin:'https://gemini.google.com'},URLSearchParams,
    fetch:async path=>{
      calls.push(path)
      return new Response(JSON.stringify([['wrb.fr','other','[]'],['wrb.fr','jSf9Qc',JSON.stringify(body)]]))
    }})
  run('test',{op:'bootstrap'})
  const query=()=>run('test',{op:'usage'})
  query()
  query()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(query())),{ready:true,windows:[
    {type:1,used:0,reset:1797602274},{type:2,used:0.02671357,reset:1797843474}]})
  assert.equal(calls.length,1)
  assert.match(calls[0],/batchexecute.*rpcids=jSf9Qc/)
})

test('account mode permissions use only GetUserStatus and independent rollout flags', async()=>{
  async function read(caps,flags,switched=false){
    const body=[]
    body[17]=caps
    const config={SNlM0e:'fixture',oPEP7c:'one',TSDtV:JSON.stringify({flags})}
    const calls=[]
    const run=runInNewContext('('+source+')',{TextDecoder,window:{WIZ_global_data:config},
      document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},URLSearchParams,
      fetch:async path=>{
        calls.push(path)
        return new Response(JSON.stringify([['wrb.fr','otAQ7b',JSON.stringify(body)]]))
      }})
    run('test',{op:'bootstrap'})
    const query=()=>run('test',{op:'modes'})
    query()
    query()
    if(switched)config.oPEP7c='two'
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls.length,1)
    assert.match(calls[0],/batchexecute.*rpcids=otAQ7b/)
    return JSON.parse(JSON.stringify(query()))
  }
  const flags={45833744:true,45883073:true,45925331:true}
  assert.deepEqual(await read([200],flags),{ready:true,task:true,agent:false})
  assert.deepEqual(await read([299],flags),{ready:true,task:false,agent:true})
  assert.deepEqual(await read([200,299],{}),{ready:true,task:false,agent:false})
  assert.deepEqual(await read([200,299],flags,true),{error:'session'})
  assert.deepEqual(await read(null,flags),{error:'protocol'})
})

function streamPayload(calls) {
  const requests=calls.filter(([path])=>path.endsWith('StreamGenerate') || path.includes('StreamGenerate?'))
  assert.equal(requests.length,1)
  return JSON.parse(JSON.parse(requests[0][1].body.get('f.req'))[1])
}

test('protocol chat explicitly selects chat, media requests keep their original payload',async()=>{
  for(const kind of ['text','image','video']){
    const {calls}=await simulate([frame(kind)],kind)
    const data=streamPayload(calls)
    assert.equal(data[49],kind==='text'?0:null)
  }
})

async function simulateTask(caps,feature,history=false){
  const delays=[]
  const calls=[]
  const body=[]
  body[17]=caps
  const config={SNlM0e:'fixture',oPEP7c:'fixture',TSDtV:JSON.stringify({flags:{45833744:true,45829880:feature}})}
  const run=runInNewContext('('+source+')',{TextDecoder,window:{WIZ_global_data:config},
    document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},URLSearchParams,crypto:webcrypto,
    setTimeout:(fn,ms)=>{delays.push(ms);fn()},fetch:async(path,options)=>{
      calls.push([path,options])
      if(path.includes('otAQ7b'))return new Response(JSON.stringify([['wrb.fr','otAQ7b',JSON.stringify(body)]]))
      if(path.includes('StreamGenerate'))return new Response(frame('text',history?'':'OK'))
      if(path.includes('hNvQHb')){
        const candidate=['rc_one',['OK']]
        const turns=[[['c_one','r_other'],null,null,[[['rc_one',['wrong']]]]],
          [['c_one','r_one'],null,null,[[candidate]]]]
        return new Response(JSON.stringify([['wrb.fr','hNvQHb',JSON.stringify([turns])]]))
      }
      throw Error('unexpected path')
    }})
  run('job',{op:'bootstrap'})
  run('job',{op:'modes'})
  await new Promise(resolve=>setImmediate(resolve))
  const action={op:'protocol',kind:'task',prompt:'fixture',fileCount:0}
  const dispatch=run('job',action)
  run('job',action)
  await new Promise(resolve=>setImmediate(resolve))
  return {calls,delays,dispatch,run,config,result:run('job',{op:'poll'})}
}

test('task uses the account feature, preserves prompt and polls only its own turn',async()=>{
  for(const feature of [undefined,40,41,35]){
    const {calls,result,delays}=await simulateTask([200],feature,feature===41)
    assert.deepEqual(delays,feature===41?[1000]:[])
    const data=streamPayload(calls)
    assert.equal(data[49],feature??40)
    assert.equal(data[0][0],'fixture')
    assert.equal(result.text,'OK')
  }
})

test('successful task reuses only the same page and account mode check',async()=>{
  const {calls,run,config}=await simulateTask([200],40)
  run('next',{op:'bootstrap'})
  assert.equal(run('next',{op:'modes'}).task,true)
  assert.equal(calls.length,2)
  assert.equal(run('next',{op:'poll'}).text,undefined)
  config.oPEP7c='other'
  run('other',{op:'bootstrap'})
  assert.equal(run('other',{op:'modes'}).ready,undefined)
  assert.equal(calls.length,3)
})

test('missing task entitlement or unknown feature cannot submit a chat instead',async()=>{
  for(const [caps,feature] of [[[299],40],[[200],999]]){
    const {dispatch,calls}=await simulateTask(caps,feature)
    assert.equal(dispatch.error,'preflight')
    assert.equal(calls.length,1)
  }
})

for (const kind of ['text','task']) test(kind+' streams UTF-8 snapshots before EOF and replaces revisions',async()=>{
  let controller,submissions=0
  const response=new Response(new ReadableStream({start(c){controller=c}}))
  const config={SNlM0e:'fixture',oPEP7c:'fixture',TSDtV:JSON.stringify({flags:{45833744:true}})}
  const run=runInNewContext('('+source+')',{TextDecoder,window:{WIZ_global_data:config},
    document:{querySelector:()=>null},location:{origin:'https://gemini.google.com'},URLSearchParams,crypto:webcrypto,
    fetch:async path=>{
      if(path.includes('otAQ7b')){
        const status=[]
        status[17]=[200]
        return new Response(JSON.stringify([['wrb.fr','otAQ7b',JSON.stringify(status)]]))
      }
      submissions++
      return response
    }})
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  const poll=(after=0)=>JSON.parse(JSON.stringify(run('job',{op:'poll',after})))
  run('job',{op:'bootstrap'})
  if(kind==='task'){
    run('job',{op:'modes'})
    await tick()
  }
  run('job',{op:'protocol',kind,prompt:'fixture',fileCount:0})
  const first=Buffer.from(frame('text','你好')+'\r\n')
  const split=first.indexOf('你')+1
  controller.enqueue(first.subarray(0,split))
  await tick()
  assert.deepEqual(poll(),{})
  controller.enqueue(first.subarray(split))
  await tick()
  assert.deepEqual(poll(),{partial:'你好',version:1})
  assert.deepEqual(poll(1),{})
  controller.enqueue(Buffer.from(frame('text','你好')+'\n'+frame('text','您好，世界')+'\n'))
  await tick()
  assert.deepEqual(poll(1),{partial:'您好，世界',version:2})
  controller.enqueue(Buffer.from(frame('text','您好，世界！')))
  controller.close()
  await tick()
  assert.deepEqual(poll(2),{ready:true,text:'您好，世界！'})
  assert.equal(submissions,1)
})
