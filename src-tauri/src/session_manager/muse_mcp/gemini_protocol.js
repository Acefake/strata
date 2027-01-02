// The page owns session credentials. Only status, reply text and media counts cross the bridge.
(id, action) => {
  if (location.origin !== 'https://gemini.google.com') return action.op === 'bootstrap' ? {} : {error:'session'}
  const config = window.WIZ_global_data
  const key = '__strata_' + id
  if (action.op==='poll' && window[key]?.result?.error==='preflight') return {error:'preflight'}
  if (action.op==='bootstrap' && document.querySelector('#captcha-form')) return {error:'verify'}
  if (!config?.SNlM0e || !config.oPEP7c) {
    if (action.op==='bootstrap' && !document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) return {}
    return {error:action.op==='poll' ? 'poll_auth' : 'auth'}
  }
  if (action.op==='bootstrap') window[key] ||= {files:[], chunks:[], account:config.oPEP7c}
  const state = window[key]
  if (!state) return {error:'session'}
  if (state.account !== config.oPEP7c) return {error:'session'}
  if (action.op === 'bootstrap') return {ready:true}
  if (action.op === 'started') return {started:state.started === true}
  if (action.op === 'media') return {url:state.urls?.[action.index]}
  if (action.op === 'poll') {
    if (state.result) return state.result
    return state.version > (action.after || 0) ? {version:state.version,partial:state.partial} : {}
  }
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
  if (action.op==='modes') {
    // Reuse only a recent successful task in this page and signed-in session.
    // Keep prompts, response state and file handles isolated per turn.
    const recent = window.__strataRecentTask
    if (!state.modesPending && recent && recent.config === config &&
        recent.account === state.account && recent.flags === config.TSDtV &&
        recent.expires > Date.now()) {
      state.taskFeature = recent.feature
      return recent.modes
    }
    if (!state.modesPending) {
      state.modesPending = true
      request('batchexecute', [], 'otAQ7b').then(frames=>{
        if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'session'
        const caps = frames[0]?.[17]
        if (!Array.isArray(caps) || !caps.length || !caps.every(Number.isInteger)) throw 'protocol'
        // GetUserStatus field 18 and the signed-in web client's rollout flags.
        // Remy tasks (200) and the standalone Agent thread (299) have separate gates.
        const flags = JSON.parse(config.TSDtV).flags
        const feature = flags['45829880'] ?? 40
        const task = caps.includes(200) && flags['45833744'] === true && [40,41,35].includes(feature)
        if (task) {
          state.taskFeature = feature
          state.checkedFlags = config.TSDtV
          state.expires = Date.now() + 60000
        }
        const agent = caps.includes(299) && flags['45883073'] === true &&
          flags['45925331'] === true && config.u21JSd !== true && config.Qd7BXc !== false
        state.modes = {ready:true,task,agent}
      }).catch(error=>{state.modes={error:typeof error==='string'?error:'protocol'}})
    }
    return state.modes || {}
  }
  if (action.op==='usage') {
    if (!state.usagePending) {
      state.usagePending = true
      request('batchexecute', [], 'jSf9Qc').then(frames=>{
        if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'session'
        const metrics = frames.find(frame=>Array.isArray(frame?.[1]))?.[1]
        if (!metrics) throw 'protocol'
        // Only return the two documented time windows. No session or opaque account data.
        const windows = metrics.filter(item=>item?.[2]===1 || item?.[2]===2)
          .map(item=>({type:item[2], used:item[1], reset:item[3]?.[0]?.[0]}))
        state.usage = {ready:true,windows}
      }).catch(error=>{state.usage={error:typeof error==='string'?error:'protocol'}})
    }
    return state.usage || {}
  }
  if (action.op!=='protocol') return {error:'protocol'}
  if (state.files.length !== action.fileCount || state.chunks.length) return {error:'upload'}
  if (state.started) return {ready:true}
  const task = action.kind === 'task'
  const textTurn = task || action.kind === 'text'
  if (task && !state.taskFeature) return {error:'preflight'}
  state.started = true

  async function request(route, payload, rpc, onFrame) {
    const params = new URLSearchParams({rt:'c', hl:config.TuX5cc || 'en', _reqid:String(Date.now()%1000000)})
    if (config.cfb2h) params.set('bl',config.cfb2h)
    if (config.FdrFJe) params.set('f.sid',config.FdrFJe)
    const headers = {'X-Same-Domain':'1'}
    if (rpc==='otAQ7b') params.set('source-path','/app')
    if (rpc==='jSf9Qc') params.set('source-path','/usage')
    if (rpc) params.set('rpcids',rpc)
    else headers['x-goog-ext-525005358-jspb'] = JSON.stringify([payload[59],1])
    const data = rpc ? [[[rpc,JSON.stringify(payload),null,'generic']]] : [null,JSON.stringify(payload)]
    const response = await fetch('/_/BardChatUi/data/'+route+'?'+params,{
      method:'POST', redirect:'error', headers,
      body:new URLSearchParams({at:config.SNlM0e,'f.req':JSON.stringify(data)})
    })
    if (response.status===429) throw rpc==='hNvQHb' ? 'poll_limit' : 'limit'
    if (response.status===401) throw rpc==='hNvQHb' ? 'poll_auth' : 'auth'
    if (response.status===403) throw rpc==='hNvQHb' ? 'poll_verify' : 'verify'
    if (!response.ok) throw 'protocol'
    const frames=[]
    let seen=false
    function parseLine(line) {
      if (!line.trimStart().startsWith('[')) return
      for (const row of JSON.parse(line)) {
        if (row[0]!=='wrb.fr' || typeof row[2]!=='string' || (rpc && row[1]!==rpc)) continue
        const frame=JSON.parse(row[2])
        seen=true
        if (onFrame) onFrame(frame)
        else frames.push(frame)
      }
    }
    if (onFrame && response.body?.getReader) {
      // Transport chunks may split both a UTF-8 character and a JSON frame.
      const reader=response.body.getReader()
      const decoder=new TextDecoder()
      let tail=''
      try {
        while (true) {
          const {value,done}=await reader.read()
          if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'session'
          const lines=(tail+decoder.decode(value,{stream:!done})).split('\n')
          tail=lines.pop()
          for (const line of lines) parseLine(line)
          if (done) break
        }
        parseLine(tail)
      } catch (error) {
        await reader.cancel().catch(()=>{})
        throw error
      } finally {
        reader.releaseLock()
      }
    } else {
      for (const line of (await response.text()).split('\n')) parseLine(line)
    }
    if (!seen) throw 'protocol'
    return frames
  }

  const imageTag = /<Image\b[^>]*\bsrc\s*=\s*["'](?:https?:\/\/googleusercontent\.com\/)?image_generation_content\/[^"']+["'][^>]*>/gi
  function extract(candidate) {
    const text = candidate?.[1]?.[0]
    const rich = candidate?.[12] || []
    const field = i => Array.isArray(rich[i]) ? rich[i] : rich.at(-1)?.[i+1]
    const urls = action.kind!=='video'
      ? (field(7)?.[0] || []).map(item=>item?.[0]?.[3]?.[3])
      : [field(59)?.[0]?.[0]?.[0]?.[0]?.[7]?.[1]]
    state.urls = [...new Set(urls.filter(url=>typeof url==='string' && /^https:\/\//.test(url)))]
    if (textTurn) {
      const caption = typeof text==='string' ? text : ''
      if (state.urls.length) return {ready:true,text:caption.replace(imageTag,'').trim(),count:state.urls.length}
      if (caption.match(imageTag)) return null
      return caption.trim() ? {ready:true,text:caption} : null
    }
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
    const prefix = {image:'Generate an image: ',video:'Generate a video using Veo: ',text:'',task:''}
    payload[0]=[prefix[action.kind]+action.prompt,0,null,files.length?files:null,null,null,0]
    payload[1]=[config.TuX5cc || 'en']
    payload[2]=['','','',null,null,null,null,null,null,'']
    Object.assign(payload,{6:[1],7:1,10:1,11:0,17:[[0]],18:0,27:1,30:[4],41:[1],53:0,
      59:crypto.randomUUID().toUpperCase(),61:[],68:1,79:1,80:1})
    if (window.WIZ_global_data?.oPEP7c !== state.account) throw 'preflight'
    // StreamGenerate field 50 is userSelectedFeatureMode. Leave media jobs unchanged.
    if (textTurn) payload[49] = task ? state.taskFeature : 0
    let cid,rid,candidate
    await request('assistant.lamda.BardFrontendService/StreamGenerate',payload,null,frame=>{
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
        const text=next[1]?.[0]
        if (textTurn && typeof text==='string') {
          // Gemini emits cumulative snapshots, including occasional revisions.
          const partial=text.replace(imageTag,'').replace(/<Image\b[^>]*$/i,'')
          if (partial.trim() && partial!==state.partial) {
            state.partial=partial
            state.version=(state.version || 0)+1
          }
        }
      }
    })
    const result=extract(candidate)
    if (result) return result
    if (!cid || !rid) throw 'protocol'
    const message=candidate?.[1]?.[0] || ''
    if (action.kind==='text' && !message.match(imageTag)) throw 'protocol'
    if (!task && message && !/generating|creating|working on|in progress|ready|生成中|正在|稍后|制作中|video_gen_chip|image_generation/i.test(message)) throw 'no_media'
    // Only read the turn returned by this submission, never the latest unrelated reply.
    for (let i=0;i<(task ? 113 : action.kind==='video'?110:18);i++) {
      // A short task can finish just after StreamGenerate closes. Read only
      // this turn and back off to the media cadence for longer work.
      const delay = task ? Math.min(9000, 1000 * 2 ** i) : 9000
      await new Promise(resolve=>setTimeout(resolve,delay))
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
    throw task ? 'uncertain' : 'no_media'
  }
  generate().then(result=>{
    if (task && state.modes?.task && state.expires > Date.now()) {
      window.__strataRecentTask = {config, account:state.account, flags:state.checkedFlags,
        feature:state.taskFeature, modes:state.modes, expires:state.expires}
    }
    state.result=result
  },error=>{
    if (task) delete window.__strataRecentTask
    state.result={error:typeof error==='string'?error:'uncertain'}
  })
  return {ready:true}
}
