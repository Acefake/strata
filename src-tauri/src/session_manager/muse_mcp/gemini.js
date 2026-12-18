// Evaluated only in the dedicated profile-bound WebView. Every operation is synchronous
// from the native caller's perspective, even when waiting for a browser fetch.
(id, action) => {
  if (location.origin !== 'https://gemini.google.com') return action.op === 'init' ? {} : {error:'session'}
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const first = selector => all(selector).find(visible)
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.title || '').trim()
  const find = re => all('button,[role="menuitem"],[role="option"],[role="menuitemradio"]').find(el =>
    visible(el) && !el.closest('model-response,user-query') && re.test(label(el)))
  const editor = first('rich-textarea [contenteditable=true],.ql-editor[contenteditable=true],[role=textbox][contenteditable=true]')
  const key = '__strata_' + id
  const ready = {ready:true}
  if (first('iframe[src*="recaptcha"][title*="challenge"],#captcha-form')) return {error:'verify'}
  if (first('a[href*="accounts.google.com/ServiceLogin"]') || find(/^(sign in|登录|登入)$/i)) return {error:'auth'}
  const authenticated = () => first('a[href*="accounts.google.com/SignOutOptions"],[aria-label*="Google Account" i],[aria-label*="Google 账号"],[aria-label*="Google 帐号"],[aria-label*="Google 帳戶"],[data-ogsr-up] img')
  const previews = () => {
    const nodes = all('file-preview,attachment-preview,.file-preview,.attachment-preview,[data-test-id="file-preview"],button[aria-label*="Remove file"],button[aria-label*="移除文件"]')
      .filter(el=>visible(el) && !el.closest('user-query,model-response'))
    return nodes.filter(el=>!nodes.some(parent=>parent!==el && parent.contains(el)))
  }
  const empty = () => editor && !editor.innerText.trim() && !previews().length && !all('input[type=file]').some(el=>el.files.length)
  if (action.op === 'init') {
    if (!editor || !authenticated()) return {}
    if (!empty()) return {error:'draft'}
    window[key] ||= {kind:action.kind, files:[], chunks:[]}
    return ready
  }
  const s = window[key]
  if (!s) return {error:'session'}
  const path = location.pathname
  if (s.path && path !== s.path) return {error:'session'}
  if (s.sent && /\/app\/[^/]+/.test(path)) s.path = path
  const limit = /reached (?:your |the )?(?:daily )?limit|try again (?:tomorrow|in \d+ hours)|已达到.{0,12}上限|已用完.{0,12}额度|明天再试/i
  const limited = text => {
    const match = text.match(/(\d+)\s*(hours?|minutes?|小时|分钟)/i)
    return {error:'limit', seconds:match ? Number(match[1])*(/hour|小时/i.test(match[2]) ? 3600 : 60) : 60}
  }
  const alert = all('[role=alert],mat-snack-bar-container,[role=dialog]').find(el=>visible(el) && limit.test(el.innerText))
  if (alert) return limited(alert.innerText)
  const mode = s.kind === 'image' ? /^(?:create|generate) (?:an? )?images?\b|^(?:生成|制作|创建|绘制)(?:图片|图像)|^画图/i
    : /^(?:create|generate) (?:a )?videos?\b|^(?:生成|制作|创建)视频|^Veo\b/i
  const selected = () => all('[aria-pressed=true],[aria-selected=true],[aria-checked=true],.selected-tool,tool-chip,mat-chip,button[aria-label*="Remove"],button[aria-label*="移除"]').some(el =>
    visible(el) && mode.test(label(el).replace(/^(remove|deselect|移除|取消选择)\s*/i,'')))
  const send = () => first('button.send-button,button[data-test-id="send-button"]') || find(/^(send( message| prompt)?|submit|发送(消息|提示)?|提交)$/i)
  const normalize = text => text.replace(/\s+/g,' ').trim()
  const attached = () => {
    const current=previews()
    if (current.length !== s.files.length) return false
    if (!s.files.length) return !all('input[type=file]').some(el=>el.files.length)
    if (!s.attachedAt || Date.now()-s.attachedAt<900 || first('mat-progress-spinner,mat-progress-bar,[role=progressbar],.uploading')) return false
    if (current.some(el=>el.matches('.error,[aria-invalid=true]') || el.querySelector('.error,[aria-invalid=true],[role=alert]') ||
      /failed|unsupported|出错|失败|不支持/i.test(el.innerText))) return false
    if (!s.confirmed) s.confirmed=current
    return current.every(el=>s.confirmed.includes(el))
  }
  const prepared = () => authenticated() && editor && normalize(editor.innerText) === normalize(s.prompt) && attached() &&
    send() && !send().disabled && send().getAttribute('aria-disabled') !== 'true'
  switch (action.op) {
    case 'mode': {
      if (selected()) return ready
      const choice = find(mode)
      if (choice && !s.chosen && !choice.disabled && choice.getAttribute('aria-disabled') !== 'true') {
        choice.click()
        s.chosen = true
      } else if (!s.opened && !s.chosen) {
        const tools = find(/^(tools|show tools|open tools|工具|显示工具|打开工具)/i)
        if (tools) { tools.click(); s.opened=true }
      }
      return {}
    }
    case 'chunk': s.chunks.push(action.data); return ready
    case 'file':
      s.files.push(new File(s.chunks.map(data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0))),action.name,{type:action.mime}))
      s.chunks=[]
      return ready
    case 'attach': {
      if (!authenticated()) return {error:'auth'}
      if (!empty() || s.attachedAt) return {error:'upload'}
      const transfer = new DataTransfer()
      s.files.forEach(file=>transfer.items.add(file))
      const input = all('input[type=file]').find(el=>!el.accept || el.accept.includes('image'))
      if (input) {
        if (!input.multiple && s.files.length>1) return {error:'upload'}
        input.files=transfer.files
        input.dispatchEvent(new Event('change',{bubbles:true}))
      } else {
        editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}))
      }
      s.attachedAt=Date.now()
      return ready
    }
    case 'uploaded': return attached() ? ready : {}
    case 'prompt': {
      if (!editor || editor.innerText.trim()) return {error:'draft'}
      s.prompt=action.prompt
      editor.focus()
      if (!document.execCommand('insertText',false,s.prompt)) {
        editor.textContent=s.prompt
        editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:s.prompt}))
      }
      return ready
    }
    case 'prepared': return prepared() ? ready : {}
    case 'send':
      if (s.sent || !prepared() || !selected()) return {error:'state'}
      s.old = new Set(all('model-response,user-query'))
      s.oldUrls = new Set(all('img,video,source').map(el=>el.currentSrc || el.src))
      s.sent=true
      send().click()
      return ready
    case 'result': {
      const turns = all('user-query,model-response').filter(el=>!s.old.has(el))
      if (!turns.length) return {}
      if (!turns[0].matches('user-query') || turns.length>2) return {error:'session'}
      if (normalize(turns[0].querySelector('.query-text')?.innerText || turns[0].innerText) !== normalize(s.prompt)) return {}
      const reply=turns[1]
      if (!reply?.matches('model-response')) return {}
      if (limit.test(reply.innerText)) return limited(reply.innerText)
      if (/can't generate|cannot generate|无法生成|违反.*政策/i.test(reply.innerText)) return {error:'blocked'}
      const selector = s.kind==='video' ? 'video' : 'generated-image img,image-generation-result img,img.image-generated,img[data-test-id="generated-image"]'
      const media = all(selector,reply)
      const generating = reply.matches('[aria-busy=true],.loading,.streaming') ||
        all('mat-progress-spinner,mat-progress-bar,[role=progressbar],[aria-busy=true],.skeleton,.loading,.placeholder',reply).some(visible)
      const complete = all('message-actions,response-actions,.response-footer,button[aria-label*="Good response"],button[aria-label*="Copy response"],button[aria-label*="复制回答"],button[aria-label*="复制回复"]',reply).some(visible)
      if (generating || !complete || !media.length || media.some(el=>el.tagName==='IMG'
        ? !el.complete || el.naturalWidth<64 || el.naturalHeight<64
        : el.readyState<1 || !el.videoWidth || !el.videoHeight)) {
        s.urls=null
        return {}
      }
      const urls = [...new Set(media.map(el=>el.currentSrc || el.src || el.querySelector('source')?.src)
        .filter(url=>url && !s.oldUrls.has(url) && /^(blob:https:\/\/gemini\.google\.com\/|https:\/\/|data:image\/)/i.test(url)))]
      if (!urls.length || find(/^(stop response|stop generating|停止生成|停止回答)/i)) return {}
      if (JSON.stringify(urls)!==JSON.stringify(s.urls)) { s.urls=urls; s.since=Date.now(); return {} }
      return Date.now()-s.since>=1200 ? {ready:true,count:urls.length} : {}
    }
    case 'download': {
      const url = s.urls[action.index]
      const parsed = new URL(url)
      if (parsed.protocol==='https:' && (parsed.port || !/(^gemini\.google\.com$|\.(googleusercontent|googlevideo)\.com$)/.test(parsed.hostname))) return {error:'download'}
      if (s.index !== action.index) {
        s.index=action.index
        s.bytes=null
        s.failure=null
        fetch(url,{credentials:'include',redirect:'error'}).then(async response=>{
          if (!response.ok || Number(response.headers.get('content-length'))>536870912) throw Error()
          const reader=response.body.getReader()
          const parts=[]
          let size=0
          while (true) {
            const {done,value}=await reader.read()
            if (done) break
            size+=value.byteLength
            if (size>536870912) { await reader.cancel(); throw Error() }
            parts.push(value)
          }
          s.bytes=new Uint8Array(await new Blob(parts).arrayBuffer())
        }).catch(()=>{s.failure=url.startsWith('https:') ? {ready:true,url} : {error:'download'}})
      }
      return s.failure || (s.bytes ? {ready:true,size:s.bytes.length} : {})
    }
    case 'read': {
      const chunk=s.bytes.subarray(action.offset,action.offset+384*1024)
      let text=''
      for(let i=0;i<chunk.length;i+=8192) text+=String.fromCharCode(...chunk.subarray(i,i+8192))
      return {data:btoa(text)}
    }
    default: return {error:'unknown'}
  }
}
