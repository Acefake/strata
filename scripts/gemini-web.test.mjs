import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const script = readFileSync(new URL('../src-tauri/src/session_manager/muse_mcp/gemini.js', import.meta.url), 'utf8')
for (const kind of ['image', 'video']) test('Gemini ' + kind, async t => {
  const browser = await chromium.launch({ channel: process.env.GEMINI_TEST_CHANNEL || 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => route.fulfill({contentType:'text/html', body:`
    <model-response><generated-image><img src="/old"></generated-image></model-response>
    <rich-textarea><div contenteditable="true"></div></rich-textarea>
    <button aria-label="Tools" onclick="document.querySelector('aside').hidden=false">Tools</button>
    <aside hidden><button role="menuitem" onclick="this.setAttribute('aria-pressed','true')">Create ${kind === 'image'?'images':'video'}</button></aside>
    <input type="file" multiple onchange="document.querySelector('u').innerHTML='<file-preview>reference</file-preview>'"><u></u>
    <button class="send-button" onclick="window.sent=(window.sent||0)+1">Send</button>` }))
  await page.goto('https://gemini.google.com/app')
  const step = (op, extra={}) => page.evaluate(`(${script})('test',${JSON.stringify({op,...extra})})`)
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<button id="login">Sign in</button>'))
  assert.equal((await step('init',{kind})).error,'auth')
  await page.evaluate(()=>document.querySelector('#login').remove())
  assert.ok(!(await step('init',{kind})).ready)
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<a aria-label="Google Account">Account</a><file-preview>old</file-preview>'))
  assert.equal((await step('init',{kind})).error,'draft')
  await page.evaluate(()=>document.querySelector('file-preview').remove())
  assert.ok((await step('init',{kind})).ready)
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div role="alert">Try again in 2 hours</div>'))
  assert.deepEqual(await step('mode'),{error:'limit',seconds:7200})
  await page.evaluate(()=>document.querySelector('[role=alert]').remove())
  for(let i=0;i<3;i++) await step('mode')
  assert.ok((await step('mode')).ready)
  await step('chunk',{data:'QUJD'})
  await step('file',{name:'reference.png',mime:'image/png'})
  await step('attach')
  assert.ok(!(await step('uploaded')).ready)
  assert.equal(await page.locator('input').evaluate(el=>el.files[0].size),3)
  await page.waitForTimeout(1100)
  await page.evaluate(()=>document.querySelector('file-preview').classList.add('error'))
  assert.ok(!(await step('uploaded')).ready)
  await page.evaluate(()=>document.querySelector('file-preview').classList.remove('error'))
  assert.ok((await step('uploaded')).ready)
  await step('prompt',{prompt:'a blue lake'})
  assert.ok((await step('prepared')).ready)
  await step('send')
  await step('send')
  assert.equal(await page.evaluate(()=>window.sent),1)
  assert.ok(!(await step('result')).ready)
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<user-query>a blue lake</user-query><model-response>progress<img src="/poster"></model-response>'))
  assert.ok(!(await step('result')).ready)
  const size = await page.evaluate(async kind=>{
    history.pushState(null,'','/app/abc')
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=128
    const ctx=canvas.getContext('2d')
    ctx.fillRect(0,0,128,128)
    const blob=await new Promise(resolve=>{
      if(kind==='image') return canvas.toBlob(resolve)
      // One 128x128 VP8 frame, generated offline so the test needs no capture device.
      const frame = 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHLTbuMU6uEElTDZ1OsggEY7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpSrXsYMPQkBNgIxMYXZmNjMuMS4xMDBXQYxMYXZmNjMuMS4xMDAWVK5ryK4BAAAAAAAAP9eBAXPFiA03D4om03r1nIEAIrWcg3VuZIiBAIaFVl9WUDiDgQEj44OEO5rKAOCQsIGAuoGAmoECVbCEVbmBARJUw2fWc3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2My4xLjEwMHNzsWPAi2PFiA03D4om03r1Z8igRaOHRU5DT0RFUkSHk0xhdmM2My4xLjEwMCBsaWJ2cHgfQ7Z1xOeBAKO/gQAAgJAFAJ0BKoAAgAAARwiFhYiZhIgCAgAGKA8IdVSa7iHVUmu4h1VJruIdVSa7iHVUmu4h1VH4AP7/q1CA'
      resolve(new Blob([Uint8Array.from(atob(frame),c=>c.charCodeAt(0))],{type:'video/webm'}))
    })
    const src=URL.createObjectURL(blob)
    const reply=document.querySelector('model-response:last-of-type')
    reply.innerHTML=kind==='video'?'<video src="'+src+'"></video>':'<generated-image><img src="'+src+'"></generated-image>'
    reply.setAttribute('aria-busy','true')
    reply.insertAdjacentHTML('beforeend','<message-actions>Copy</message-actions>')
    return blob.size
  },kind)
  assert.ok(!(await step('result')).ready)
  await page.waitForTimeout(1600)
  assert.ok(!(await step('result')).ready)
  await page.evaluate(()=>document.querySelector('[aria-busy]').removeAttribute('aria-busy'))
  await step('result')
  await page.waitForTimeout(1600)
  const result=await step('result')
  assert.equal(result.count,1)
  await step('download',{index:0})
  await page.waitForTimeout(150)
  assert.equal((await step('download',{index:0})).size,size)
  const bytes=Buffer.from((await step('read',{offset:0})).data,'base64')
  assert.equal(bytes.length,size)
  assert.equal(bytes.subarray(0,4).toString('hex'),kind==='image'?'89504e47':'1a45dfa3')
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<user-query>another prompt</user-query>'))
  assert.equal((await step('result')).error,'session')
  await page.evaluate(()=>history.pushState(null,'','/app/other'))
  assert.equal((await step('result')).error,'session')
})
