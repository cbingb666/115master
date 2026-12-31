import assert from 'node:assert/strict'
import { scanVideoFolder } from './verifyLibrary.mjs'

const numbered = 'jav:DEMO-001'
const other = 'douban:mock_interstellar'

function readFilm(target, seed = false) {
  return target.evaluate(async ({ key, seed }) => {
    const info = (await indexedDB.databases()).find(db => db.name.startsWith('115master_media_library_'))
    const read = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const db = await read(indexedDB.open(info.name))
    try {
      const tx = db.transaction(['records', 'bindings'], seed ? 'readwrite' : 'readonly')
      const complete = new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      const records = tx.objectStore('records')
      const bindings = tx.objectStore('bindings')
      const [record, items] = await Promise.all([read(records.get(key)), read(bindings.getAll())])
      if (seed) {
        const alternate = items.find(row => row.fileUid.endsWith('::200'))
        alternate.mediaKey = key
        alternate.matchedSource = 'Manual'
        delete record.fieldSources
        bindings.put(alternate)
        records.put(record)
      }
      await complete
      return { record, bindings: items.filter(row => row.mediaKey === key) }
    }
    finally {
      db.close()
    }
  }, { key: numbered, seed })
}

export async function verifyFilmRefresh(page, origin, capture) {
  await scanVideoFolder(page, `${origin}/?recent=library#/library`)
  const { record: original, bindings } = await readFilm(page, true)
  const storageState = await page.context().storageState({ indexedDB: true })
  const site = storageState.origins.find(site => site.origin === origin)
  site.indexedDB = site.indexedDB.filter(db => db.name !== '115master_cache_v2-dev')
  const url = `${origin}/?filmRefetch=1&recent=filmRefresh`

  for (const phone of [false, true]) {
    const device = phone ? 'phone' : 'desktop'
    const context = await page.context().browser().newContext({
      storageState,
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: 'reduce',
    })
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      let mode = 'hold'
      let held = Promise.withResolvers()
      let count = 0
      const requests = []
      const updatedTitle = '重新发现的演示影片'
      const html = title => `<div class="container"><h3>DEMO-001 ${title}</h3><div class="movie"><div class="info">
        <p><span class="header">識別碼:</span><span>DEMO-001</span></p>
      </div></div></div>`
      const reply = (route, title) => route.fulfill({ contentType: 'text/html', body: html(title) })
      await context.route('**/mock-film-refresh/**', async (route) => {
        const request = new URL(route.request().url())
        requests.push(`${request.pathname}${request.search}`)
        if (!request.pathname.endsWith('/www.javbus.com/DEMO-001')) {
          await route.fulfill({ status: 404 })
          return
        }
        count++
        if (mode === 'hold')
          held.resolve(route)
        else if (mode === 'missing')
          await route.fulfill({ status: 404 })
        else
          await reply(route, updatedTitle)
      })

      const target = await context.newPage()
      const errors = []
      target.on('pageerror', error => errors.push(error.message))
      const detail = key => target.locator(`[data-app-library-detail][data-film="${key}"]`)
      const toast = title => target.locator('.ui-toast__title-text').filter({ hasText: title })
      const trigger = target.getByRole('button', { name: '更多选项', exact: true })
      const refresh = target.locator('[data-action="refresh-film"]')
      const menu = target.locator('#lib-film-options[open]')
      const card = target.locator(`#rail-all .lib-pcard[data-film="${numbered}"]`)
      const title = text => detail(numbered).getByRole('heading', { name: text, exact: true })
      const openNumbered = () => card.locator('[data-action="open-film"]').click()
      const requestFromJavBus = () => target.waitForRequest(request => request.url().includes('/mock-film-refresh/www.javbus.com/DEMO-001'), { timeout: 5000 })
      const start = async () => {
        await trigger.click()
        await refresh.click()
        await menu.waitFor({ state: 'hidden' })
      }

      await target.goto(`${url}#/library`)
      await openNumbered()
      await title(original.title).waitFor()
      const version = detail(numbered).locator('[data-file-uid$="::200"] .ver-select')
      const progress = detail(numbered).getByRole('progressbar', { name: '播放进度' })
      await version.click()
      assert.equal(await version.getAttribute('aria-pressed'), 'true')
      const play = detail(numbered).getByRole('button', { name: '继续播放', exact: true })
      await play.waitFor()
      const resumeAt = await progress.getAttribute('value')
      const firstRequest = requestFromJavBus()
      await start()
      await toast('正在重新获取影片资料…').waitFor()
      await title(original.title).waitFor()
      assert.equal(await play.isEnabled(), true)
      await firstRequest
      await trigger.click()
      assert.equal(await refresh.isDisabled(), true)
      await capture?.(`film-refresh-${device}-pending`, target)
      await target.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      const first = await held.promise
      assert.equal(count, 1)
      await reply(first, updatedTitle)
      await toast('影片资料已更新').waitFor()
      await title(updatedTitle).waitFor()
      assert.equal(await version.getAttribute('aria-pressed'), 'true')
      assert.equal(await play.isEnabled(), true)
      assert.equal(await progress.getAttribute('value'), resumeAt)
      await detail(numbered).locator('[data-file-uid$="::200"] [data-action="manage-file"]').click()
      await target.getByRole('menuitem', { name: '取消收藏', exact: true }).waitFor()
      await target.keyboard.press('Escape')
      await trigger.click()
      await menu.getByRole('button', { name: '资料来源' }).click()
      const sources = target.getByRole('dialog', { name: '资料来源' })
      await sources.getByText('JavBus', { exact: true }).waitFor()
      await capture?.(`film-refresh-${device}-sources`, target)
      await target.keyboard.press('Escape')

      const { record: saved, bindings: savedBindings } = await readFilm(target)
      assert.equal(saved.title, updatedTitle)
      assert.equal(saved.plot, original.plot)
      assert.deepEqual(saved.actors, original.actors)
      assert.deepEqual(saved.ratings, original.ratings)
      assert.deepEqual(savedBindings, bindings)
      await detail(numbered).locator('[data-action="back-home"]').click()
      await card.getByText(updatedTitle, { exact: true }).waitFor()
      await capture?.(`film-refresh-${device}-list`, target)
      await openNumbered()
      await title(updatedTitle).waitFor()
      await target.reload()
      await title(updatedTitle).waitFor()

      mode = 'missing'
      await start()
      await toast('重新获取数据失败').waitFor()
      await target.getByText('来源未返回有效匹配', { exact: true }).waitFor()
      await title(updatedTitle).waitFor()
      await capture?.(`film-refresh-${device}-retry`, target)
      mode = 'updated'
      await target.getByRole('button', { name: '重试', exact: true }).click()
      await toast('影片资料已是最新').waitFor()
      assert.equal(count, 3)

      mode = 'hold'
      held = Promise.withResolvers()
      const lastRequest = requestFromJavBus()
      await start()
      await lastRequest
      const oldRequest = await held.promise
      await target.evaluate(hash => location.hash = hash, `#/library/film/${other}`)
      await detail(other).waitFor()
      await toast('正在重新获取影片资料…').waitFor({ state: 'hidden' })
      await reply(oldRequest, '过期的影片资料').catch(() => {})
      assert.equal(await toast('影片资料已更新').count(), 0)
      await target.evaluate(hash => location.hash = hash, `#/library/film/${numbered}`)
      await title(updatedTitle).waitFor()
      assert.ok(requests.every(path => /DEMO-001/i.test(path)), JSON.stringify(requests))

      if (!phone) {
        await target.evaluate(() => location.hash = '#/library')
        await target.locator('#rail-all').getByRole('button', { name: /^潮汐来信，.*查看详情$/ }).click()
        await target.getByRole('heading', { name: '潮汐来信', exact: true }).waitFor()
        await context.route('**/mock-assets/tide.nfo', async (route) => {
          const original = await route.fetch()
          const text = await original.text()
          await route.fulfill({ response: original, body: text.replace('<title>潮汐来信</title>', '<title>潮汐来信修订版</title>') })
        })
        await start()
        await toast('影片资料已更新').waitFor()
        await target.getByRole('heading', { name: '潮汐来信修订版', exact: true }).waitFor()
        await capture?.('film-refresh-local-nfo', target)
      }
      assert.deepEqual(errors, [], '详情页不应出现未处理异常')
    }
    finally {
      await context.close()
    }
  }
}
