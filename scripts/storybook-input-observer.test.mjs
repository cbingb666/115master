import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
// 此测试由 Canvas CI 独立运行，需要真实 Chromium，不属于任何包的 Vitest 单测 project。
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { inputEvents, installInputObserver } from './storybook-input-observer.mjs'

const require = createRequire(new URL('../packages/ui/package.json', import.meta.url))
const { chromium } = require('playwright')

test('布局通知不会误报，原生输入与脚本事件仍可检出', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.addInitScript(installInputObserver)
    await page.goto(`data:text/html,${encodeURIComponent(`
      <style>body { margin: 0 } form { padding: 40px }</style>
      <script>
        setTimeout(() => {
          document.body.innerHTML = '<form><button type="button">Run</button><input aria-label="Value"></form>'
        }, 50)
      </script>
    `)}`)
    await page.getByRole('button').waitFor()
    await page.waitForTimeout(300)

    const events = async () => inputEvents(await page.evaluate(() => globalThis.__storybookInertEvents))
    const clear = async () => page.evaluate(() => {
      globalThis.__storybookInertEvents = []
    })

    assert.deepEqual(await events(), [])

    await page.getByRole('button').hover()
    assert.ok((await events()).some(event => event.type === 'pointermove' && event.trusted))
    await clear()

    await page.getByRole('button').click()
    assert.ok((await events()).some(event => event.type === 'click' && event.trusted))
    await clear()

    await page.getByRole('textbox').focus()
    await page.keyboard.type('value')
    assert.ok((await events()).some(event => event.type === 'input' && event.trusted))
    await clear()

    for (const type of ['pointerover', 'pointerenter', 'pointerout', 'pointerleave']) {
      await page.getByRole('button').dispatchEvent(type)
      assert.ok((await events()).some(event => event.type === type && !event.trusted))
      await clear()
    }
  }
  finally {
    await browser.close()
  }
})
