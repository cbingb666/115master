import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { argv, env } from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { extractScriptCat, installScriptCatUserScript } from '../../packages/playwright115/src/scriptCat.ts'

const { chromium } = createRequire(resolve('apps/monkey/package.json'))('playwright')
const script = readFileSync(argv[2] || 'apps/monkey/dist/115master-magnet.user.js')
const root = mkdtempSync(join(tmpdir(), 'magnet-browser-'))
const cat = argv[3] || join(root, 'scriptcat')
const signal = AbortSignal.timeout(90000)
const magnet = `magnet:?xt=urn:btih:${'ab'.repeat(20)}`
const results = []
let context
try {
  if (!argv[3])
    await extractScriptCat(cat, signal)
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    hasTouch: true,
    // No system protocol handlers or desktop session in this disposable profile.
    env: { ...env, HOME: root, PATH: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, DBUS_SESSION_BUS_ADDRESS: 'disabled:' },
    args: [`--disable-extensions-except=${cat}`, `--load-extension=${cat}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
  })
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
  await installScriptCatUserScript(context, worker, script, signal)
  const page = await context.newPage()
  const session = await context.newCDPSession(page)
  await session.send('Page.enable')
  let external = 0
  let popups = 0
  let submits = 0
  session.on('Page.frameRequestedNavigation', ({ url }) => {
    if (/^magnet:/i.test(url))
      external++
  })
  session.on('Page.windowOpen', () => popups++)
  await context.route('**/*', (route) => {
    if (route.request().url() === 'https://example.test/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><style>body{font:18px system-ui;margin:70px}td{padding:16px;border:1px solid #ccc}</style><h2>示例资源</h2><table id="magnet-table"></table>' })
    submits++
    return route.abort()
  })
  await page.goto('https://example.test/')
  await page.evaluate(() => {
    // Observe the event after dispatch. The fixture never cancels a successful case.
    window.addEventListener('click', (e) => {
      window.observed = e
      if (document.querySelector('table')?.dataset.cancel)
        e.preventDefault()
    }, true)
  })
  const buttons = async () => (await session.send('Accessibility.getFullAXTree')).nodes.filter(n => n.role.value === 'button')
  for (const [name, href, mode = 'normal', intercept = true] of [
    ['nested blank', magnet],
    ['outer whitespace', ` \t${magnet}\n`],
    ['display name', `${magnet}&dn=Demo File 01`],
    ['encoded', `${magnet.replace('urn:btih:', 'URN%3ABTIH%3A')}&dn=Demo%20File`],
    ['mixed case', magnet.replace('magnet:', 'MaGnEt:')],
    ['stopped', magnet, 'stop'],
    ['host open', magnet, 'open'],
    ['host cancelled before table', magnet, 'cancel', false],
    ['generic cancelled on bubble', magnet, 'bubble', false],
    ['generic nested', magnet, 'generic'],
    ['selection', magnet, 'drag', false],
    ['modifier', magnet, 'modifier', false],
    ['touch', magnet, 'touch', false],
    ['ordinary', '#ordinary', 'normal', false],
    ['invalid', magnet.slice(0, -1), 'normal', false],
    ['native', magnet, 'native'],
  ]) {
    await page.bringToFront()
    await page.evaluate(({ href, mode }) => {
      window.observed = null
      const table = document.querySelector('table')
      table.id = mode === 'bubble' || mode === 'generic' ? 'ordinary' : 'magnet-table'
      table.dataset.cancel = mode === 'cancel' ? '1' : ''
      table.innerHTML = '<tbody><tr><td><a target="_blank"><span><b>示例文件</b></span></a></td><td>120 MB</td></tr></tbody>'
      table.querySelector('a').setAttribute('href', href)
      if (mode === 'drag')
        table.querySelector('a').draggable = false
      table.onclick = (event) => {
        if (mode === 'stop')
          event.stopPropagation()
        if (mode === 'open')
          window.open('about:blank', '_blank')
        if (mode === 'bubble')
          event.preventDefault()
      }
    }, { href, mode })
    external = 0
    popups = 0
    const target = page.locator('b')
    if (mode === 'drag') {
      await target.evaluate(el => el.style.cssText = 'user-select:text;-webkit-user-drag:none')
      const rect = await target.boundingBox()
      await page.mouse.move(rect.x + 1, rect.y + 6)
      await page.mouse.down()
      await page.mouse.move(rect.x + rect.width - 1, rect.y + 6, { steps: 5 })
      await page.mouse.up()
      assert.equal(await page.evaluate(() => window.observed?.defaultPrevented ?? false), false)
    }
    else if (mode === 'touch') {
      await target.tap({ noWaitAfter: true })
    }
    else {
      await target.click({ noWaitAfter: true, modifiers: mode === 'modifier' ? ['Control'] : [] })
    }
    await delay(120)
    const prevented = await page.evaluate(() => window.observed?.defaultPrevented ?? false)
    const actions = await buttons()
    if (intercept)
      assert.deepEqual(actions.map(button => button.name.value), ['一键下载', '选择位置下载', '复制链接', '原生打开'])
    console.log(JSON.stringify({ name, prevented, actions: actions.length, external, popups, submits }))
    results.push([name, prevented, actions.length, intercept ? popups + external : 0, submits, intercept, mode])
    if (env.MAGNET_EVIDENCE && mode === 'stop')
      await page.screenshot({ path: join(env.MAGNET_EVIDENCE, 'table.png'), clip: { x: 0, y: 30, width: 490, height: 320 } })
    if (mode === 'native') {
      const button = actions.find(n => n.name.value === '原生打开')
      const { model } = await session.send('DOM.getBoxModel', { backendNodeId: button.backendDOMNodeId })
      await page.mouse.click((model.border[0] + model.border[4]) / 2, (model.border[1] + model.border[5]) / 2)
      await delay(150)
      console.log('native action', { external, popups, submits })
      assert.deepEqual([external, popups, submits, (await buttons()).length], [1, 0, 0, 0])
    }
    for (const tab of context.pages()) {
      if (tab !== page && tab.url() === 'about:blank')
        await tab.close()
    }
    await page.keyboard.press('Escape')
  }
  for (const [name, prevented, count, attempts, sent, hit, mode] of results)
    assert.deepEqual([prevented, count, attempts, sent], [hit || mode === 'cancel' || mode === 'bubble', hit ? 4 : 0, 0, 0], name)
}
finally {
  await context?.close()
  rmSync(root, { recursive: true, force: true })
}
