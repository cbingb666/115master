import assert from 'node:assert/strict'
import { scanVideoFolder } from './verifyLibrary.mjs'

export async function verifyFilmSources(page, origin, capture) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await scanVideoFolder(page, `${origin}/#/library`)
  const movie = 'douban:mock_interstellar'
  const numbered = 'jav:DEMO-001'
  const untracked = 'douban:mock_orbital_chronicle'
  const openFilm = (target, key) => target.locator(`#rail-all [data-action="open-film"][data-film="${key}"]`).click()
  /** 首页也有更多菜单。等到影片记录就绪，避免提前打开首页或详情骨架的菜单。 */
  const more = target => target.locator('[data-app-library-detail][data-film] .lib-detail-more > button')
  const source = target => target.getByRole('button', { name: '资料来源' })
  const panel = target => target.getByRole('dialog', { name: '资料来源' })
  const focused = locator => locator.evaluate(el => document.activeElement === el)
  async function checkMenu(target, themeOption, hasSources = false, isDetail = false) {
    const menu = target.locator('#lib-film-options[open] .lib-film-menu')
    await menu.waitFor()
    const entries = ['影库设置', '扫描与匹配', themeOption]
    if (isDetail)
      entries.push('HR', '重新获取数据')
    if (hasSources)
      entries.push('资料来源')
    assert.deepEqual(await menu.locator(':scope > *').evaluateAll(items => items.map(item => item.tagName === 'HR' ? item.tagName : item.textContent.trim())), entries)
    const settings = menu.getByRole('button', { name: '影库设置' })
    assert.ok(await focused(settings))
    await target.keyboard.press('ArrowDown')
    assert.ok(await focused(menu.getByRole('button', { name: '扫描与匹配' })))
    await target.keyboard.press('Tab')
    assert.ok(await focused(menu.getByRole('button', { name: themeOption })))
    if (isDetail) {
      await target.keyboard.press('ArrowDown')
      assert.ok(await focused(menu.getByRole('button', { name: '重新获取数据' })))
    }
    if (hasSources) {
      await target.keyboard.press('ArrowDown')
      assert.ok(await focused(source(target)))
    }
    await target.keyboard.press('Tab')
    assert.ok(await focused(settings))
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByRole('button', { name: '更多选项' }).click()
  await checkMenu(page, '深色模式')
  await page.keyboard.press('Escape')
  for (const key of [movie, numbered]) {
    await openFilm(page, key)
    await more(page).click()
    await source(page).click()
    const sheet = panel(page)
    await sheet.waitFor()
    assert.equal(await sheet.locator('a').count(), 0)
    assert.match(await sheet.textContent(), key === movie ? /豆瓣/ : /番号/)
    assert.match(await sheet.textContent(), /评分、封面/)
    if (key === numbered) {
      assert.match(await sheet.textContent(), /导演、演员/)
      assert.doesNotMatch(await sheet.textContent(), /原名|别名/)
      await capture?.('film-sources-numbered', page)
    }
    await page.keyboard.press('Escape')
    assert.ok(await focused(more(page)))
    await page.locator('[data-action="back-home"]').click()
    await page.locator('#rail-all').waitFor()
  }

  /** 用扫描索引的副本模拟旧记录和跨站重刮，保留实际页面的读库、路由与焦点流程。 */
  const storageState = await page.context().storageState({ indexedDB: true })
  const site = storageState.origins.find(site => site.origin === origin)
  site.indexedDB = site.indexedDB.filter(db => db.name !== '115master_cache_v2-dev')
  const records = site.indexedDB.flatMap(db => db.stores).find(store => store.name === 'records').records.map(row => row.value)
  const entry = 'https://movie.douban.com/subject/900000001/'
  const legacyEntry = 'https://javdb.com/v/mock-demo-001'
  records.find(row => row.mediaKey === movie).fieldSources = [
    { id: 'Douban', detailUrl: entry, fields: ['title', 'plot', 'directors', 'actors', 'originalTitle', 'genres:0', 'genres:1'] },
    { id: 'TMDB', detailUrl: 'https://www.themoviedb.org/movie/900000002', fields: ['primaryRating'] },
    { id: 'NFO', fields: ['poster', 'backdrop', 'stills'] },
  ]
  const legacyRecord = records.find(row => row.mediaKey === numbered)
  assert.deepEqual(legacyRecord.sources, ['JavDB'])
  delete legacyRecord.fieldSources
  legacyRecord.detailUrl = legacyEntry
  const noSourceRecord = records.find(row => row.mediaKey === untracked)
  delete noSourceRecord.fieldSources
  delete noSourceRecord.detailUrl
  noSourceRecord.sources = []

  for (const phone of [false, true]) {
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
    const context = await page.context().browser().newContext({ storageState, viewport, isMobile: phone, hasTouch: phone })
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.fulfill({ body: 'mock entry', contentType: 'text/plain' }))
      const target = await context.newPage()
      await target.emulateMedia({ colorScheme: 'light' })
      await target.goto(`${origin}/#/library`)
      await openFilm(target, untracked)
      await more(target).click()
      await checkMenu(target, '深色模式', false, true)
      if (!phone)
        await capture?.('film-sources-untracked', target)
      await target.keyboard.press('Escape')
      await target.locator('[data-action="back-home"]').click()
      await openFilm(target, numbered)
      await more(target).click()
      if (!phone)
        await capture?.('film-sources-legacy-menu', target)
      await checkMenu(target, '深色模式', true, true)
      await source(target).click()
      const sheet = panel(target)
      assert.deepEqual(await sheet.locator('.lib-film-site').allTextContents(), ['JavDB'])
      assert.equal(await sheet.getByRole('link', { name: 'JavDB，在新标签页打开', exact: true }).getAttribute('href'), legacyEntry)
      assert.equal(await sheet.locator('.lib-film-fields').count(), 0, '旧记录只展示已保存的站点')
      await capture?.(`film-sources-legacy-${phone ? 'phone' : 'desktop'}`, target)
      await target.keyboard.press('Escape')
      await target.locator('[data-action="back-home"]').click()
      await openFilm(target, movie)
      const scroll = target.locator('[data-app-library-scroll]')
      await target.locator('.lib-dt-rate').waitFor()
      assert.match(await target.locator('.lib-dt-rate').textContent(), /9.1 分 · 豆瓣/)
      for (const theme of ['light', 'dark']) {
        await target.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
        await target.locator(`html[data-theme="${theme}"]`).waitFor()
        await more(target).click()
        await checkMenu(target, theme === 'light' ? '深色模式' : '浅色模式', true, true)
        await target.keyboard.press('End')
        assert.ok(await focused(source(target)))
        await target.keyboard.press('ArrowRight')
        await sheet.waitFor()
        assert.ok(await focused(sheet.locator('h2')))
        assert.deepEqual(await sheet.locator('.lib-film-site').allTextContents(), ['豆瓣', 'TMDB', '本地 NFO', '来源未记录'])
        assert.equal(await sheet.locator('a').count(), 2)
        const box = await sheet.boundingBox()
        const button = await more(target).boundingBox()
        assert.equal(box.width, phone ? viewport.width : 336)
        assert.equal((await sheet.locator('header').boundingBox()).height, phone ? 48 : 44)
        if (phone) {
          assert.equal(box.y + box.height, viewport.height)
        }
        else {
          assert.equal(box.y, button.y + button.height + 8)
          assert.ok(Math.abs(box.x + box.width - button.x - button.width) < 1)
        }
        await capture?.(`film-sources-${phone ? 'phone' : 'desktop'}-${theme}`, target)
        await target.keyboard.press('ArrowLeft')
        assert.ok(await focused(source(target)))
        await source(target).click()
        await sheet.getByRole('button', { name: '返回更多' }).click()
        assert.ok(await focused(source(target)))
        await source(target).click()
        await target.mouse.click(3, 3)
        assert.ok(await focused(more(target)))
      }
      await scroll.evaluate(el => el.scrollTop = 100)
      const position = await scroll.evaluate(el => el.scrollTop)
      const url = target.url()
      await more(target).click()
      await source(target).click()
      await target.keyboard.press('Tab')
      assert.ok(await focused(sheet.getByRole('button', { name: '返回更多' })))
      const [popup] = await Promise.all([target.waitForEvent('popup'), sheet.locator('a').first().click()])
      await popup.waitForURL(entry)
      assert.equal(await popup.evaluate(() => window.opener), null)
      await popup.close()
      assert.equal(target.url(), url)
      assert.equal(await scroll.evaluate(el => el.scrollTop), position)
      if (phone) {
        await target.setViewportSize({ width: 320, height: 360 })
        const box = await sheet.boundingBox()
        assert.ok(box.height <= 252)
        assert.ok(await sheet.locator('.lib-film-sources').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth))
        await capture?.('film-sources-narrow', target)
        await target.mouse.move(160, box.y + 10)
        await target.mouse.down()
        await target.mouse.move(160, box.y + 100, { steps: 6 })
        await target.mouse.up()
      }
      else {
        await target.keyboard.press('Escape')
      }
      await sheet.waitFor({ state: 'hidden' })
      assert.ok(await focused(more(target)))
    }
    finally {
      await context.close()
    }
  }
}
