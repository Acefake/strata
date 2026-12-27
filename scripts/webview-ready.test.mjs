import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src-tauri/src/session_manager/webview_scripts.rs', import.meta.url), 'utf8')
const probe = source.match(/const DOM_PAINT_READY_JS: &str = r#"([\s\S]*?)"#;/)[1]

function page(hostname) {
  const editor = {
    tagName: 'TEXTAREA', nodeType: 1, className: '',
    getBoundingClientRect: () => ({ width: 300, height: 50, top: 200, bottom: 250, left: 10, right: 310 }),
  }
  const body = {
    innerText: '',
    querySelectorAll: selector => selector.includes('textarea') ? [editor] : [],
  }
  const document = { readyState: 'interactive', visibilityState: 'hidden', body, querySelectorAll: () => [] }
  const location = { hostname, href: 'https://' + hostname + '/' }
  const window = { innerWidth: 800, innerHeight: 600 }
  const check = now => runInNewContext(probe, {
    location, document, window, getComputedStyle: () => ({}), Date: { now: () => now },
  })
  return { check, document, location, editor }
}

for (const host of ['muse.ai', 'gemini.google.com', 'www.doubao.com']) {
  test(host + ' can show a stable editor before all resources finish', () => {
    const { check } = page(host)
    assert.equal(check(1000), false)
    assert.equal(check(1050), false)
    assert.equal(check(1150), true)
  })
}

test('blank, loading, unstyled and skeleton pages stay hidden', () => {
  for (const change of [
    p => { p.location.href = 'about:blank' },
    p => { p.document.readyState = 'loading' },
    p => { p.document.querySelectorAll = () => [{ sheet: null }] },
    p => { p.editor.className = 'skeleton' },
    p => { p.document.body.querySelectorAll = () => [] },
  ]) {
    const p = page('muse.ai')
    change(p)
    assert.equal(p.check(1000), false)
    assert.equal(p.check(2000), false)
  }
})
