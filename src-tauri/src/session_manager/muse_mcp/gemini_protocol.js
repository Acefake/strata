// The page owns session credentials. Only status, reply text and media counts cross the bridge.
(id, action) => {
  if (location.origin !== 'https://gemini.google.com') return action.op === 'bootstrap' ? {} : {error:'session'}
  const config = window.WIZ_global_data
  const key = '__strata_' + id
  if (action.op==='poll' && window[key]?.result?.error==='preflight') return {error:'preflight'}
  if (action.op==='bootstrap' && document.querySelector('#captcha-form')) return {error:'verify'}
  if (!config?.SNlM0e || !config.oPEP7c) {
    if (action.op==='bootstrap' && !document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) return {}
    return {error:'auth'}
  }
  if (action.op==='bootstrap') window[key] ||= {files:[], chunks:[], account:config.oPEP7c}
  const state = window[key]
  if (!state) return {error:'session'}
  if (state.account !== config.oPEP7c) return {error:'session'}
  if (action.op === 'bootstrap') return {ready:true}
  if (action.op === 'media') return {url:state.urls?.[action.index]}
  if (action.op === 'poll') return state.result || {}
  if (action.op==='chunk' && !state.started) {
    state.chunks.push(action.data)
    return {ready:true}
  }
  if (action.op==='file' && !state.started) {
    const parts=state.chunks.map(data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0)))
    const file=new File(parts,action.name,{type:action.mime})
    if (!file.size) return {error:'upload'}
    state.files.push(file)
    state.chunks=[]
    return {ready:true}
  }
  if (action.op!=='protocol') return {error:'protocol'}
  if (state.files.length !== action.fileCount || state.chunks.length) return {error:'upload'}
  if (state.started) return {ready:true}
  state.started = true

  async function request(route, payload, rpc) {
    const params = new URLSearchParams({rt:'c', hl:config.TuX5cc || 'en', _reqid:String(Date.now()%1000000)})
    if (config.cfb2h) params.set('bl',config.cfb2h)
    if (config.FdrFJe) params.set('f.sid',config.FdrFJe)
    const headers = {'X-Same-Domain':'1'}
    if (rpc) params.set('rpcids',rpc)
    else headers['x-goog-ext-525005358-jspb'] = JSON.stringify([payload[59],1])
    const data = rpc ? [[[rpc,JSON.stringify(payload),null,'generic']]] : [null,JSON.stringify(payload)]
    const response = await fetch('/_/BardChatUi/data/'+route+'?'+params,{
      method:'POST', redirect:'error', headers,
      body:new URLSearchParams({at:config.SNlM0e,'f.req':JSON.stringify(data)})
    })
    if (response.status===429) throw 'limit'
    if (response.status===401) throw 'auth'
    if (response.status===403) throw 'verify'
    if (!response.ok) throw 'protocol'
    const frames=[]
    for (const line of (await response.text()).split('\n')) {
      if (!line.trimStart().startsWith('[')) continue
      for (const row of JSON.parse(line)) {
        if (row[0]==='wrb.fr' && typeof row[2]==='string' && (!rpc || row[1]===rpc)) frames.push(JSON.parse(row[2]))
      }
    }
    if (!frames.length) throw 'protocol'
    return frames
  }

  function extract(candidate) {
    const text = candidate?.[1]?.[0]
    if (action.kind==='text') return typeof text==='string' && text.trim() ? {ready:true,text} : null
    const rich = candidate?.[12] || []
    const field = i => Array.isArray(rich[i]) ? rich[i] : rich.at(-1)?.[i+1]
    const urls = action.kind==='image'
      ? (field(7)?.[0] || []).map(item=>item?.[0]?.[3]?.[3])
      : [field(59)?.[0]?.[0]?.[0]?.[0]?.[7]?.[1]]
    state.urls = [...new Set(urls.filter(url=>typeof url==='string' && /^https:\/\//.test(url)))]
    if (state.urls.length) return {ready:true,count:state.urls.length}
    if (/reached (?:your |the )?(?:daily )?limit|已达到.{0,12}上限|已用完.{0,12}额度/i.test(text)) throw 'limit'
  }

  async function generate() {
    const files=[]
    for (const file of state.files) {
      if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'preflight'
      const body=new FormData()
      body.append('file',file)
      const res=await fetch('https://content-push.googleapis.com/upload',{
        method:'POST',redirect:'error',body,
        headers:{'X-Tenant-Id':'bard-storage','Push-ID':config.qKIAYe || 'feeds/mcudyrk2a4khkz'}
      }).catch(()=>{throw 'upload'})
      if (!res.ok) throw 'upload'
      const ref=await res.text().catch(()=>{throw 'upload'})
      if (!ref || ref.length>8192 || ref.includes('<')) throw 'upload'
      files.push([[ref],file.name])
    }
    const payload=Array(81).fill(null)
    const prefix = {image:'Generate an image: ',video:'Generate a video using Veo: ',text:''}
    payload[0]=[prefix[action.kind]+action.prompt,0,null,files.length?files:null,null,null,0]
    payload[1]=[config.TuX5cc || 'en']
    payload[2]=['','','',null,null,null,null,null,null,'']
    Object.assign(payload,{6:[1],7:1,10:1,11:0,17:[[0]],18:0,27:1,30:[4],41:[1],53:0,
      59:crypto.randomUUID().toUpperCase(),61:[],68:1,79:1,80:1})
    if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'preflight'
    const frames=await request('assistant.lamda.BardFrontendService/StreamGenerate',payload)
    let cid,rid,candidate
    for (const frame of frames) {
      const [chat,reply] = Array.isArray(frame?.[1]) ? frame[1] : []
      if (chat?.startsWith?.('c_') && reply?.startsWith?.('r_')) {
        if (cid && (chat!==cid || reply!==rid)) throw 'session'
        cid=chat
        rid=reply
      }
      const next=frame?.[4]?.[0]
      if (next?.[0]?.startsWith?.('rc_')) {
        if (!cid || (candidate && next[0]!==candidate[0])) throw 'session'
        candidate=next
      }
    }
    const result=extract(candidate)
    if (result) return result
    if (action.kind==='text' || !cid || !rid) throw 'protocol'
    const message=candidate?.[1]?.[0] || ''
    if (message && !/generating|creating|working on|in progress|ready|生成中|正在|稍后|制作中|video_gen_chip|image_generation/i.test(message)) throw 'no_media'
    // Only read the turn returned by this submission, never the latest unrelated reply.
    for (let i=0;i<(action.kind==='video'?110:18);i++) {
      await new Promise(resolve=>setTimeout(resolve,9000))
      const history=await request('batchexecute',[cid,10,null,1,[1],[4],null,1],'hNvQHb')
      for (const frame of history) {
        const turn=frame?.[0]?.find?.(row=>row?.[0]?.[0]===cid && row?.[0]?.[1]===rid)
        const choices=turn?.[3]?.[0]
        const matching=candidate ? choices?.find?.(choice=>choice?.[0]===candidate[0])
          : choices?.length===1 ? choices[0] : null
        const ready=extract(matching)
        if (ready) return ready
      }
    }
    throw 'no_media'
  }
  generate().then(result=>{state.result=result},error=>{
    state.result={error:typeof error==='string'?error:'uncertain'}
  })
  return {ready:true}
}
