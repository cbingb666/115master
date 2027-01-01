import assert from 'node:assert/strict'
import process from 'node:process'

export async function verifyLibrarySources(page, origin, capture, { touch = false, theme = 'light' } = {}) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.goto(origin)
  const dialog = page.locator('dialog.app-preferences-dialog[open]')
  const nav = dialog.getByRole('navigation', { name: '偏好设置分类' })
  const click = locator => touch ? locator.tap() : locator.click()
  async function snap(name) {
    if (!capture)
      return
    await page.waitForFunction(() => !document.querySelector(
      '.ui-navigation-stack__page[class*="-active"], .ui-navigation-stack__title[class*="-active"], dialog[data-ui-modal-state="opening"]',
    ))
    await capture(`source-${touch ? 'touch' : 'desktop'}-${theme}-${name}`, page)
  }
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
  const link = route => dialog.locator(`[data-pref-link="${route}"]`)
  const row = dialog.locator('[data-action="pref-goto-sources"]')
  const back = parent => click(button(`返回${parent}`))
  const sources = 'library/sources'
  const keys = `${sources}/keys`
  const keyRow = link(keys)
  const editor = id => dialog.locator(`[data-source-config="${id}"]`)
  const panel = id => dialog.locator(`[data-source-panel="${id}"]`)
  const enabled = id => panel(id).locator('[data-source-active="true"]')
  const ids = list => list.evaluateAll(rows => rows.map(row => row.dataset.sourceId))
  const keyInput = id => editor(id).getByLabel(id === 'TMDB' ? 'API Read Access Token' : 'API Key', { exact: true })
  const focused = locator => locator.evaluate(node => node === document.activeElement)
  const expected = {
    movie: ['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'],
    tv_episode: ['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch'],
    anime: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'],
    jav_code: ['JavDB', 'JavBus', 'AVBase'],
  }

  if (touch) {
    await click(button('打开菜单', page))
    await click(button('偏好设置', page.getByRole('dialog', { name: '导航菜单' })))
  }
  else {
    await click(button('偏好设置', page))
  }
  await click(button('影库', nav))
  await row.waitFor()
  assert.match(await row.textContent(), /10 个在线来源/)
  await snap('library')
  const scroller = touch ? '.ui-navigation-stack__content' : '[data-preferences-scroll-pane]'
  const scrollTop = locator => locator.evaluate((node, selector) => node.closest(selector).scrollTop, scroller)
  const scrollTo = (locator, top) => locator.evaluate((node, { selector, top }) => {
    node.closest(selector).scrollTop = top
  }, { selector: scroller, top })
  await scrollTo(row, 80)
  const libraryScroll = await scrollTop(row)
  await row.focus()
  await scrollTo(row, libraryScroll)
  await row.press('Enter')
  await keyRow.waitFor()
  await snap('sources')
  assert.match(await link(`${sources}/offline`).textContent(), /离线资料库/)
  assert.match(await keyRow.textContent(), /未设置/)
  await click(link(`${sources}/movie`))
  await panel('movie').waitFor()
  assert.deepEqual(await ids(enabled('movie')), expected.movie)
  assert.equal(await panel('movie').getByText('TMDB', { exact: true }).count(), 0)
  await back('影片来源')
  assert.equal(await focused(link(`${sources}/movie`)), true)
  await click(keyRow)
  await snap('keys')

  async function configure(id, value) {
    await click(link(`${keys}/${id}`))
    await keyInput(id).fill(value)
    assert.equal(await keyInput(id).getAttribute('type'), 'password')
    await click(button('验证并配置', editor(id)))
    await link(`${keys}/${id}`).getByText('✓ 已配置', { exact: true }).waitFor()
  }

  await configure('TMDB', 'mock-source-first')
  await back('影片来源')
  await back('影库')
  assert.equal(await focused(row), true)
  assert.equal(await scrollTop(row), libraryScroll)
  assert.match(await row.textContent(), /11 个在线来源/)
  await click(row)
  assert.match(await keyRow.textContent(), /已配置 1 个/)
  for (const [id, defaults] of Object.entries(expected)) {
    await click(link(`${sources}/${id}`))
    await panel(id).waitFor()
    assert.deepEqual(await ids(enabled(id)), id === 'jav_code' ? defaults : [...defaults, 'TMDB'])
    if (id === 'movie') {
      const tmdbHandle = panel(id).getByRole('button', { name: /^移动 TMDB/ })
      if (touch) {
        await click(tmdbHandle)
        await click(page.getByRole('menuitem', { name: '移到首位' }))
      }
      else {
        const start = await tmdbHandle.boundingBox()
        const destination = await panel(id).getByRole('button', { name: /^移动 豆瓣/ }).boundingBox()
        assert.ok(start && destination)
        const x = start.x + start.width / 2
        await page.mouse.move(x, start.y + start.height / 2)
        await page.mouse.down()
        await page.mouse.move(x, destination.y + 3, { steps: 15 })
        await page.mouse.up()
      }
      await panel(id).locator('[data-source-active="true"]').first().locator('text=TMDB').waitFor()
    }
    if (id === 'tv_episode')
      await click(panel(id).getByRole('switch', { name: '启用 TMDB' }))
    await snap(id)
    await back('影片来源')
  }
  assert.match(await link(`${sources}/movie`).textContent(), /TMDB/)
  assert.match(await link(`${sources}/tv_episode`).textContent(), /豆瓣/)

  await click(keyRow)
  await click(link(`${keys}/TMDB`))
  await click(button('更换密钥'))
  await keyInput('TMDB').fill('mock-source-invalid')
  await click(button('验证并更换'))
  await dialog.getByRole('alert').filter({ hasText: '原有配置仍在使用' }).waitFor()
  await snap('replace-failed')
  await back('来源密钥')
  await click(link(`${keys}/TMDB`))
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await click(button('显示'))
  assert.equal(await keyInput('TMDB').inputValue(), 'mock-source-first')
  await click(button('更换密钥'))
  await keyInput('TMDB').fill('mock-source-second')
  await click(button('验证并更换'))
  await dialog.getByRole('status').filter({ hasText: '验证通过' }).waitFor()
  await snap('replaced')
  await back('来源密钥')
  await click(link(`${keys}/TMDB`))
  assert.equal(await dialog.getByText('验证通过。', { exact: true }).count(), 0)
  assert.equal(await keyInput('TMDB').inputValue(), '')
  await click(button('显示'))
  assert.equal(await keyInput('TMDB').inputValue(), 'mock-source-second')
  await click(button('隐藏'))
  await back('来源密钥')
  await back('影片来源')
  assert.match(await link(`${sources}/movie`).textContent(), /TMDB/)
  await click(link(`${sources}/tv_episode`))
  assert.equal(await panel('tv_episode').getByRole('switch', { name: '启用 TMDB' }).isChecked(), false)
  await back('影片来源')

  await click(keyRow)
  await click(link(`${keys}/TMDB`))
  await click(button('移除密钥…'))
  const confirm = page.getByRole('dialog', { name: '移除 TMDB 密钥？' })
  assert.match(await confirm.textContent(), /电影、剧集、动画/)
  await snap('remove-confirm')
  await click(button('取消', confirm))
  await confirm.waitFor({ state: 'hidden' })
  await back('来源密钥')
  assert.match(await link(`${keys}/TMDB`).textContent(), /已配置/)
  await click(link(`${keys}/TMDB`))
  await click(button('移除密钥…'))
  await click(button('移除密钥', confirm))
  await editor('TMDB').getByText('未设置', { exact: true }).waitFor()
  await back('来源密钥')
  await back('影片来源')
  assert.match(await link(`${sources}/movie`).textContent(), /豆瓣/)
  assert.match(await keyRow.textContent(), /未设置/)
  await click(link(`${sources}/tv_episode`))
  assert.equal(await panel('tv_episode').getByText('TMDB', { exact: true }).count(), 0)
  await back('影片来源')

  await click(keyRow)
  await configure('TMDB', 'mock-source-second')
  await configure('StashDB', 'mock-source-stash')
  await configure('ThePornDB', 'mock-source-porn')
  await back('影片来源')
  assert.match(await keyRow.textContent(), /已配置 3 个/)
  await click(link(`${sources}/jav_code`))
  assert.deepEqual(await ids(enabled('jav_code')), [...expected.jav_code, 'StashDB', 'ThePornDB'])
  await click(panel('jav_code').getByRole('switch', { name: '启用 StashDB' }))
  const handle = panel('jav_code').getByRole('button', { name: /^移动 ThePornDB/ })
  await handle.press('Alt+ArrowUp')
  assert.equal(await button('恢复默认顺序').isEnabled(), true)
  await click(button('恢复默认顺序'))
  assert.equal(await panel('jav_code').getByRole('switch', { name: '启用 StashDB' }).isChecked(), false)
  assert.deepEqual(await ids(enabled('jav_code')), [...expected.jav_code, 'ThePornDB'])
  await back('影片来源')

  await click(link(`${sources}/helpers`))
  for (const name of ['Wikidata', 'Bangumi Data', 'Anime Offline Database'])
    await dialog.getByText(name, { exact: true }).waitFor()
  await snap('helpers')
  await back('影片来源')
  await click(link(`${sources}/sites`))
  const jav = editor('JavDB')
  const address = jav.getByRole('textbox')
  await address.fill('https://javdb.example.test')
  await address.press('Enter')
  await jav.getByText('已保存', { exact: true }).waitFor()
  await click(button('恢复默认', jav))
  await snap('sites')
  await back('影片来源')

  if (touch) {
    await back('影库')
    await back('偏好设置')
  }
  const search = dialog.getByRole('searchbox', { name: '搜索偏好设置' })
  await search.fill('电影来源')
  await click(button('电影来源', nav))
  await panel('movie').waitFor()
  await back('影片来源')
  assert.equal(await focused(link(`${sources}/movie`)), true)
  if (touch) {
    await back('影库')
    await back('偏好设置')
  }

  await search.fill('TMDB')
  await click(button('TMDB', nav))
  await editor('TMDB').waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('[data-pref-page="library/sources/keys/TMDB"]'))
  await back('来源密钥')
  assert.equal(await focused(link(`${keys}/TMDB`)), true)
  await snap('search')
  assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth), true)
  await click(button('关闭偏好设置'))
  await dialog.waitFor({ state: 'hidden' })
  process.stdout.write(`影片来源配置、换钥、移除、排序、站点、辅助识别和搜索通过（${touch ? '触控模拟' : '桌面'}，${theme}）。\n`)
}
