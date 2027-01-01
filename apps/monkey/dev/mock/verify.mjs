import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { verifyActorAliases } from './verifyActorAliases.mjs'
import { verifyDriveKeyboard } from './verifyDriveKeyboard.mjs'
import { verifyFileTabs } from './verifyFileTabs.mjs'
import { verifyFilmCredits } from './verifyFilmCredits.mjs'
import { verifyFilmRatingSources } from './verifyFilmRatingSources.mjs'
import { verifyFilmRefresh } from './verifyFilmRefresh.mjs'
import { verifyFilmSources } from './verifyFilmSources.mjs'
import { verifyLibrary, verifyLibraryFavorites, verifyLibraryFilters, verifyLibraryMatching, verifyLibrarySidebar, verifyLibraryStills } from './verifyLibrary.mjs'
import { verifyLibraryHero } from './verifyLibraryHero.mjs'
import { verifyLibrarySources } from './verifyLibrarySources.mjs'
import { verifyLibreDmm } from './verifyLibreDmm.mjs'
import { verifyOfflineCatalog } from './verifyOfflineCatalog.mjs'
import { verifyPreviewShortcuts } from './verifyPreviewShortcuts.mjs'
import { verifyRecent } from './verifyRecent.mjs'

async function readDelivery(context, page) {
  const downloadText = async (download) => {
    assert.equal(await download.failure(), null, '浏览器下载应完成')
    return readFile(await download.path(), 'utf8')
  }
  return Promise.any([
    page.waitForEvent('download').then(downloadText),
    context.waitForEvent('page').then(async (opened) => {
      try {
        return await Promise.any([
          opened.waitForEvent('download').then(downloadText),
          opened.waitForURL(/^blob:/).then(() => opened.evaluate(async () => {
            const response = await fetch(location.href)
            return new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer())
          })),
        ])
      }
      finally {
        await opened.close()
      }
    }),
  ])
}

async function readOfflineState(page) {
  return page.evaluate(async () => {
    const { drive115 } = await import('/drive115Instance.ts')
    const tasks = await drive115.offline.getOfflineTaskLists()
    const files = await drive115.file.getFiles({ aid: 1, cid: '0', offset: 0, limit: 1000 })
    return { tasks: tasks.tasks, files: files.data }
  })
}

async function verifyShortcuts(page, origin, capture) {
  await page.goto(`${origin}/`)
  const files = page.getByRole('list', { name: '文件列表', exact: true })
  const shortcuts = page.getByRole('navigation', { name: '快捷入口', exact: true })
  for (const name of ['图片', '音频']) {
    await files.getByRole('link', { name, exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '设为快捷入口', exact: true }).click()
    await shortcuts.getByRole('link', { name, exact: true }).waitFor()
  }

  const video = shortcuts.getByRole('link', { name: '视频与字幕', exact: true })
  const picture = shortcuts.getByRole('link', { name: '图片', exact: true })
  const handle = shortcuts.getByRole('button', { name: '拖动排序：视频与字幕', exact: true })
  const order = () => shortcuts.getByRole('link').allTextContents()
  const savedOrder = () => page.evaluate(async () => {
    const { drive115 } = await import('/drive115Instance.ts')
    const response = await drive115.file.getShortcuts()
    return response.data.list.map(item => item.file_name)
  })
  const waitForTop = async (link, top) => {
    const element = await link.elementHandle()
    try {
      await page.waitForFunction(({ element, top }) => Math.abs(element.getBoundingClientRect().top - top) < 1, { element, top }, { timeout: 3000 })
    }
    finally {
      await element.dispose()
    }
  }
  const startDrag = async () => {
    await video.hover()
    const bounds = await handle.boundingBox()
    assert(bounds, '拖动把手应可见')
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    return { x, y }
  }

  const initial = ['视频与字幕', '图片', '音频']
  const swapped = ['图片', '视频与字幕', '音频']
  assert.deepEqual(await order(), initial)
  const videoBounds = await video.boundingBox()
  const pictureBounds = await picture.boundingBox()
  const { x, y } = await startDrag()
  await page.mouse.move(x, y + 8)
  await page.evaluate(() => new Promise(requestAnimationFrame))
  assert.equal(Math.round((await video.boundingBox()).y - videoBounds.y), 8, '拖起的快捷入口应随指针移动')
  assert.equal((await picture.boundingBox()).y, pictureBounds.y, '轻拖不应提前让下一项换位')
  await page.mouse.move(x, pictureBounds.y + pictureBounds.height / 2 + 6)
  await waitForTop(picture, videoBounds.y)
  assert.deepEqual(await savedOrder(), initial, '拖动预览不应保存顺序')
  await capture?.('shortcut-sort-preview')
  await page.mouse.up()
  await shortcuts.getByRole('link').first().and(picture).waitFor({ timeout: 3000 })
  await waitForTop(video, pictureBounds.y)
  assert.deepEqual(await order(), swapped)
  assert.deepEqual(await savedOrder(), swapped)
  await capture?.('shortcut-sort-saved')

  const again = await startDrag()
  await page.mouse.move(again.x, videoBounds.y + videoBounds.height / 2 - 6)
  await waitForTop(picture, pictureBounds.y)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await waitForTop(picture, videoBounds.y)
  assert.deepEqual(await order(), swapped)
  assert.deepEqual(await savedOrder(), swapped)

  await handle.press('Alt+ArrowUp')
  await waitForTop(video, videoBounds.y)
  assert.deepEqual(await order(), initial)
  assert.deepEqual(await savedOrder(), initial)
  process.stdout.write('快捷入口轻拖、相邻项让位、松手保存、Esc 取消及键盘排序通过。\n')

  const viewport = page.viewportSize()
  assert.ok(viewport)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [action, target] of [['上传到此', '选择上传目录'], ['离线下载到此', '选择保存目录']]) {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click()
    await video.hover()
    await shortcuts.getByRole('button', { name: '更多操作：视频与字幕' }).click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
    await page.getByRole('button', { name: `${target}，当前：视频与字幕`, exact: true }).waitFor()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  await page.setViewportSize(viewport)
  process.stdout.write('窄屏快捷入口更多菜单可指定上传和离线下载目录。\n')
}

async function verifyOrganizeFiles(page, origin, capture) {
  await page.goto(`${origin}/`)
  await page.getByText('欢迎使用本地演示.txt', { exact: true }).waitFor()
  assert.match(page.url(), /#\/drive\/0$/)
  assert.match(await page.getByRole('link', { name: '欢迎使用本地演示.txt' }).getAttribute('href'), /\/mock-assets\/readme.txt$/)
  await capture?.('organize-before')

  await page.getByRole('button', { name: '新建文件夹', exact: true }).click()
  const create = page.getByRole('dialog', { name: '新建文件夹', exact: true })
  await create.getByRole('textbox', { name: '文件夹名称', exact: true }).fill('冒烟新建目录')
  await create.getByRole('button', { name: '确认', exact: true }).click()
  await page.getByRole('link', { name: '冒烟新建目录', exact: true }).waitFor()
  await page.getByRole('button', { name: /^当前排序：/ }).click()
  await page.getByRole('radio', { name: '最近创建', exact: true }).click()
  await page.getByRole('button', { name: '当前排序：最近创建', exact: true }).waitFor()
  assert.match(await page.getByRole('list', { name: '文件列表', exact: true }).getByRole('listitem').first().textContent(), /冒烟新建目录/, '新建目录应排在最近创建首位')
  await page.getByRole('link', { name: '冒烟新建目录', exact: true }).hover()
  await page.getByRole('button', { name: '更多操作：冒烟新建目录', exact: true }).click()
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  const rename = page.getByRole('dialog', { name: '重命名文件夹', exact: true })
  await rename.getByRole('textbox', { name: '文件夹名称', exact: true }).fill('冒烟已改名目录')
  await rename.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('link', { name: '冒烟已改名目录', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('dialog', { name: '删除文件', exact: true }).getByRole('button', { name: '删除', exact: true }).click()
  await page.getByRole('link', { name: '冒烟已改名目录', exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '回收站', exact: true }).click()
  const trashed = page.getByRole('button', { name: '冒烟已改名目录', exact: true })
  await trashed.waitFor()
  const trash = page.getByRole('region', { name: '回收站', exact: true })
  const listView = trash.getByRole('button', { name: '切换视图，当前列表', exact: true })
  if (await listView.count())
    await listView.click()
  const folderIcon = trash.locator('[data-view-type="card"] [data-file-kind="folder"]')
  await folderIcon.waitFor()
  const { cover, glyph, centered } = await folderIcon.evaluate((icon) => {
    const cover = icon.parentElement.getBoundingClientRect()
    const glyph = icon.querySelector('svg').getBoundingClientRect()
    return {
      cover: { width: cover.width, height: cover.height },
      glyph: { width: glyph.width, height: glyph.height },
      centered: Math.abs(cover.left + cover.width / 2 - glyph.left - glyph.width / 2) < 1
        && Math.abs(cover.top + cover.height / 2 - glyph.top - glyph.height / 2) < 1,
    }
  })
  assert.ok(Math.abs(cover.height - cover.width * 9 / 16) < 1, `回收站封面应保持 16:9，实测 ${cover.width} × ${cover.height}`)
  assert.ok(Math.abs(glyph.width - cover.height * 0.61) < 1 && Math.abs(glyph.width - glyph.height) < 1 && centered)
  await capture?.('organize-trash')
  await trashed.click()
  await page.getByRole('button', { name: '还原', exact: true }).click()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await trashed.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '全部文件', exact: true }).click()
  await page.getByRole('link', { name: '冒烟已改名目录', exact: true }).waitFor()
  await capture?.('organize-restored')
  process.stdout.write('新建、最近创建排序、改名、删除及回收站还原通过。\n')

  await page.getByRole('link', { name: '欢迎使用本地演示.txt', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '移动', exact: true }).click()
  const move = page.getByRole('dialog', { name: '移动到', exact: true })
  const destinations = move.getByRole('list', { name: '文件列表', exact: true })
  for (const name of ['分页示例', '图片', '视频与字幕'])
    await destinations.getByRole('button', { name, exact: true }).waitFor()

  const viewport = page.viewportSize()
  const scroll = move.locator('[data-file-browser-scroll]')
  const thumb = move.locator('[data-ui-scrollbar-track="y"] > div')
  // 同一页目录在两种窗口高度下分别能全部放下和需要滚动。
  await page.setViewportSize({ width: 1280, height: 840 })
  await scroll.hover()
  assert.equal(await scroll.evaluate(el => el.scrollHeight - el.clientHeight), 0, '目录全部可见时不应滚入底部留白')
  await page.setViewportSize({ width: 1280, height: 650 })
  await scroll.hover()
  assert.equal(await thumb.isVisible(), false, '仅悬停时不应显示滑块')
  await page.mouse.wheel(0, 100)
  await thumb.waitFor({ state: 'visible', timeout: 3000 })
  assert.ok(await scroll.evaluate(el => el.scrollTop > 0), '目录超出可见高度时应能滚动')
  await thumb.waitFor({ state: 'hidden', timeout: 3000 })
  await page.setViewportSize(viewport)

  await destinations.getByRole('button', { name: '图片', exact: true }).click()
  await move.getByRole('button', { name: '移动到此目录', exact: true }).click()
  await move.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '欢迎使用本地演示.txt', exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '图片', exact: true }).click()
  await page.getByRole('link', { name: '欢迎使用本地演示.txt', exact: true }).waitFor()
  await capture?.('organize-moved')
  await page.getByRole('link', { name: '全部文件', exact: true }).click()
  process.stdout.write('目录选择器选择实际目标并完成移动通过。\n')
}

async function verifyNfoPreview(page, origin, capture) {
  await page.goto(`${origin}/#/drive/103`)
  const files = page.getByRole('list', { name: '文件列表', exact: true })
  const preview = page.getByRole('complementary', { name: 'NFO 预览', exact: true })
  await files.getByText('潮汐来信.nfo', { exact: true }).click()
  await preview.getByText('潮汐来信', { exact: true }).waitFor()
  await preview.getByText(/灯塔即将停用/).waitFor()
  const images = preview.locator('img')
  await images.nth(1).waitFor()
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded()
    await image.evaluate(element => element.decode())
  }
  assert.deepEqual(await images.evaluateAll(list => list.map(img => new URL(img.currentSrc).pathname).sort()), [
    '/mock-assets/tide-fanart.svg',
    '/mock-assets/tide-poster.svg',
  ])
  await images.first().scrollIntoViewIfNeeded()
  await capture?.('preview-nfo')
  await images.first().click()
  const lightbox = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Slide to #1', exact: true }) })
  await lightbox.waitFor()
  await page.keyboard.press('Escape')
  await lightbox.waitFor({ state: 'hidden' })
  await preview.getByRole('radio', { name: '原文', exact: true }).check()
  await preview.getByText(/<title>潮汐来信<\/title>/).waitFor()
  await files.getByText('发行说明.NFO', { exact: true }).click()
  await preview.getByText(/欢迎使用 115Master 本地演示/).waitFor()
  assert.equal(await images.count(), 0)

  const line = `░▒▓${'█'.repeat(73)}▓▒░`
  const bytes = [0xB0, 0xB1, 0xB2, ...Buffer.alloc(73, 0xDB), 0xB2, 0xB1, 0xB0]
  await page.route('**/mock-assets/tide.nfo', route => route.fulfill({
    contentType: 'application/octet-stream',
    body: Buffer.from([...bytes, 10, ...Buffer.from('   SPACE'), 10, ...bytes]),
  }), { times: 1 })
  await files.getByText('潮汐来信.nfo', { exact: true }).click()
  const art = preview.locator('pre').filter({ hasText: 'SPACE' })
  assert.equal(await art.textContent(), `${line}\n   SPACE\n${line}`)
  assert.equal(await art.evaluate(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === 'pre'), true)
  await preview.getByRole('button', { name: '放大', exact: true }).click()
  assert.equal(await art.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).whiteSpace === 'pre'), true)
  await preview.getByRole('button', { name: '适应宽度', exact: true }).click()
  await files.getByText('多格式演示.vtt', { exact: true }).click()
  await page.getByText('这是本地 WebVTT 字幕。', { exact: true }).waitFor()
  await preview.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '关闭字幕预览', exact: true }).click()
  assert.equal(page.url(), `${origin}/#/drive/103`)
  process.stdout.write('NFO 详情、海报和剧照、原文、CP437 字符图缩放及切换字幕预览通过。\n')
}

async function verifyImageToolbar(page, gallery, capture) {
  const toolbar = gallery.locator('.ui-lightbox__toolbar')
  await toolbar.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  const buttons = toolbar.locator('.is-right').getByRole('button')
  const viewport = page.viewportSize()
  for (const [width, size, name] of [[viewport.width, 40, 'preview-image'], [320, 32, 'preview-image-narrow']]) {
    await page.setViewportSize({ ...viewport, width })
    const styles = await buttons.evaluateAll(list => list.map((button) => {
      const { width, height, left, right } = button.getBoundingClientRect()
      return { width, height, inside: left >= 0 && right <= innerWidth, background: getComputedStyle(button).backgroundColor }
    }))
    assert.deepEqual(styles, Array.from({ length: 4 }, () => ({
      width: size,
      height: size,
      inside: true,
      background: 'rgba(0, 0, 0, 0)',
    })), '图片预览的四个按钮应完整显示，静止时只保留工具栏底色')
    await capture?.(name)
  }
  await page.setViewportSize(viewport)

  const thumbnails = toolbar.getByRole('button', { name: 'Toggle thumbnails' })
  await thumbnails.click()
  await gallery.locator('.ui-lightbox-thumbnails').waitFor({ state: 'hidden' })
  await thumbnails.click()
  await gallery.locator('.ui-lightbox-thumbnails').waitFor({ state: 'visible' })

  const fullscreen = toolbar.getByRole('button', { name: 'Toggle full-screen mode' })
  await fullscreen.click()
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains('app-image-preview'))
  await fullscreen.click()
  await page.waitForFunction(() => !document.fullscreenElement)
}

async function verifyVideoControlCorners(page, origin) {
  await page.goto(`${origin}/#/drive/103`)
  const view = page.getByRole('button', { name: /切换视图，当前/ })
  const initial = (await view.getAttribute('aria-label')).replace('切换视图，当前', '')
  const selectView = async (label) => {
    const name = `切换视图，当前${label}`
    if (await view.getAttribute('aria-label') !== name) {
      await view.click()
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      await page.getByRole('button', { name, exact: true }).waitFor()
    }
  }
  const row = page.locator('[data-app-drive-active=true]').getByRole('listitem').filter({ has: page.getByRole('link', { name: '潮汐来信.mp4', exact: true }) })

  for (const [label, control] of [
    ['卡片', row.getByRole('button', { name: '更多操作：潮汐来信.mp4', exact: true })],
    ['长廊', row.getByRole('button', { name: /查看错误详情/ })],
  ]) {
    await selectView(label)
    await control.scrollIntoViewIfNeeded()
    await row.hover()
    const hit = await control.evaluate((button) => {
      const { left, top, width, height } = button.getBoundingClientRect()
      const corner = document.elementFromPoint(left + 1, top + 1)
      const center = document.elementFromPoint(left + width / 2, top + height / 2)
      return { href: corner?.closest('a')?.href, button: button.contains(center) }
    })
    assert.deepEqual(hit, { href: `${origin}/#/video/mock-tide`, button: true }, `${label}按钮圆角外应命中视频链接，中心应命中按钮`)
    if (label === '长廊') {
      await control.click()
      const details = page.getByRole('dialog', { name: '长廊错误详情', exact: true })
      await details.getByRole('button', { name: '取消', exact: true }).click()
      await details.waitFor({ state: 'hidden' })
    }
  }

  await selectView(initial)
}

async function verifyPreviewMedia(page, origin, capture) {
  await verifyVideoControlCorners(page, origin)
  await page.goto(`${origin}/#/drive/101`)
  await page.getByText('演示图片.svg', { exact: true }).click()
  const picture = page.getByRole('dialog').getByRole('img', { name: '演示图片.svg', exact: true })
  await picture.waitFor()
  await picture.evaluate(image => image.decode())
  assert(await picture.evaluate(image => image.complete && image.naturalWidth > 0), '图片应已解码')
  const gallery = page.getByRole('dialog')
  await verifyImageToolbar(page, gallery, capture)
  const firstThumb = gallery.getByRole('button', { name: 'Slide to #1', exact: true })
  const selected = await firstThumb.boundingBox()
  assert(selected, '选中缩略图应可见')
  await page.mouse.click(selected.x + selected.width + 1, selected.y + selected.height / 2)
  const landscape = gallery.getByRole('img', { name: '横向图片.jpg', exact: true })
  await landscape.waitFor()
  let extraTabs = 0
  const countTab = () => extraTabs++
  page.context().on('page', countTab)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    gallery.getByRole('button', { name: 'Download', exact: true }).click(),
  ])
  assert.equal(download.suggestedFilename(), '横向图片.jpg', '切图后下载应使用当前网盘文件名')
  assert.equal(await download.failure(), null, '图片下载应完成')
  page.context().off('page', countTab)
  assert.equal(extraTabs, 0, '图片下载不应打开新标签页')
  assert.deepEqual(await readFile(await download.path()), await readFile(new URL('./public/mock-assets/sample.jpg', import.meta.url)), '下载内容应与原图逐字节相同')
  await gallery.getByRole('img', { name: '原图', exact: true }).waitFor()
  const bounds = await landscape.boundingBox()
  assert(bounds, '横向图片应可见')
  const touch = await page.context().newCDPSession(page)
  try {
    const y = bounds.y + bounds.height / 2
    const center = bounds.x + bounds.width / 2
    const fingers = radius => [{ id: 1, x: center - radius, y }, { id: 2, x: center + radius, y }]
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(60) })
    await page.evaluate(() => new Promise(requestAnimationFrame))
    const pinched = await landscape.boundingBox()
    assert(pinched && Math.abs(pinched.width - bounds.width * 1.5) < 1, '双指停住时图片应已同步放大至 1.5 倍')
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.mouse.move(center, y)
    await page.mouse.down()
    await page.mouse.move(center + 60, y, { steps: 3 })
    await page.mouse.up()
    await page.evaluate(() => new Promise(requestAnimationFrame))
    const panned = await landscape.boundingBox()
    assert(panned && Math.abs(panned.x - pinched.x - 60) < 1, '放大图应停在鼠标松开的位置')
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(60) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(40) })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    const x = bounds.x + bounds.width * 0.85
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const offset of [12, 36, 64, 96])
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - offset, y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await gallery.getByRole('img', { name: '透明竖图.png', exact: true }).waitFor()
    await page.mouse.move(center, y)
    await page.mouse.down()
    await page.mouse.move(center + 96, y, { steps: 6 })
    await page.mouse.up()
    await landscape.waitFor()
  }
  finally {
    await touch.detach()
  }
  await gallery.getByRole('button', { name: 'Close', exact: true }).click()
  await gallery.waitFor({ state: 'hidden' })
  process.stdout.write('图片预览工具栏布局、缩略图开关、下载、全屏、关闭和手势切图通过。\n')

  await verifyNfoPreview(page, origin, capture)
  await page.goto(`${origin}/#/video/mock-tide`)
  await page.getByRole('button', { name: '向下滚动查看影片信息' }).click()
  const movie = page.getByRole('region', { name: '影片信息', exact: true })
  const nfo = movie.getByRole('tab', { name: 'NFO' })
  await movie.getByRole('heading', { name: '潮汐来信' }).waitFor()
  assert.equal(await nfo.getAttribute('aria-selected'), 'true')
  await movie.getByText(/灯塔即将停用/).waitFor()
  await movie.getByText(/沈芦（守塔人）/).waitFor()
  for (const name of ['海报', '剧照'])
    await movie.getByRole('img', { name }).evaluate(image => image.decode())
  assert.deepEqual(
    await movie.getByRole('tab').allTextContents(),
    ['NFO', 'Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'],
    '无番号常规电影在播放页应展示 NFO 与四分类电影免 Key 源（默认聚焦 NFO 且不预发外网请求）',
  )
  await movie.locator('[data-app-movie-info-scroll]').focus()
  await page.waitForFunction(() => document.querySelector('[data-app-movie-info-overlay]')?.style.transform === 'none')
  await capture?.('player-nfo')
  await movie.getByRole('button', { name: /查看海报/ }).click()
  await page.getByRole('dialog').getByRole('img', { name: '潮汐来信-poster.svg', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  process.stdout.write('无番号视频的 NFO 详情、配图与大图预览通过。\n')

  await page.goto(`${origin}/#/video/mock-movie-video`)
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await page.locator('video').evaluate((video) => {
    video.pause()
    video.currentTime = 0
  })
  await page.getByRole('button', { name: '向下滚动查看影片信息' }).click()
  await movie.getByRole('tab', { name: 'JavDB', selected: true }).waitFor()
  await movie.getByRole('tab', { name: 'JavBus', exact: true }).click()
  await movie.getByRole('tab', { name: 'JavBus', selected: true }).waitFor()
  await movie.getByRole('tab', { name: 'JavDB', exact: true }).click()
  const comments = movie.getByRole('region', { name: '影片评论' })
  const timestamp = comments.getByRole('button', { name: '０：０１', exact: true })
  await timestamp.scrollIntoViewIfNeeded()
  await capture?.('player-comment-time')
  await timestamp.click()
  await movie.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video?.paused && !video.seeking && Math.abs(video.currentTime - 1) < 0.05
  })
  process.stdout.write('点击评论时间后已收起影片信息，视频停在第 1 秒。\n')

  await page.goto(`${origin}/#/drive/100`)
  await page.getByText('本地演示.srt', { exact: true }).click()
  await page.getByText('这是本地生成的演示视频。', { exact: true }).waitFor()
  await capture?.('preview-subtitle-file')
  await page.getByRole('button', { name: '关闭字幕预览', exact: true }).click()
  process.stdout.write('文件列表中的字幕预览正文已显示。\n')

  await page.getByText('本地演示.mp4', { exact: true }).click()
  await page.waitForURL(`${origin}/#/video/mock-video`)
  await page.reload()
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video && video.readyState >= 2 && video.duration > 0
  })
  await page.locator('video').evaluate(async (video) => {
    video.muted = true
    video.currentTime = 0
    await video.play()
  })
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 0.2)
  process.stdout.write('点击视频进入播放器，刷新深链后播放进度仍可推进。\n')

  await page.locator('video').evaluate(video => video.pause())
  const progress = page.getByRole('slider', { name: '播放进度', exact: true })
  await progress.waitFor()
  const hitArea = await progress.boundingBox()
  assert.ok(hitArea)
  await page.mouse.click(hitArea.x + hitArea.width / 3, hitArea.y + 4)
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video && !video.seeking && Math.abs(video.currentTime / video.duration - 1 / 3) < 0.05
  })
  await page.mouse.move(hitArea.x, hitArea.y - 50)
  await page.keyboard.press('ArrowRight')
  await page.locator('[data-app-player-seek-hint]').waitFor()
  assert.equal(await progress.evaluate(el => el.matches(':focus')), false, '点击后按方向键应继续使用播放器快捷键')
  for (let index = 0; index < 40 && !await progress.evaluate(el => el.matches(':focus')); index++)
    await page.keyboard.press('Tab')
  assert.equal(await progress.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'none'), true)
  const thumb = progress.locator('[data-app-player-progress-thumb]')
  assert.equal(await thumb.evaluate(el => getComputedStyle(el).outlineStyle), 'solid', 'Tab 聚焦应在滑块上显示焦点环')
  await capture?.('preview-progress-keyboard-focus')
  process.stdout.write('点击进度条后方向键仍显示跳转反馈，Tab 聚焦在滑块上显示细环。\n')

  /** Chromium 将 ResizeObserver 循环报告给 window，Playwright 的 pageerror 收不到。 */
  const resizeErrors = await page.evaluateHandle(() => {
    const errors = []
    window.addEventListener('error', (event) => {
      if (event.message?.startsWith('ResizeObserver loop'))
        errors.push(event.message)
    })
    return errors
  })
  await page.getByRole('button', { name: '播放列表', exact: true }).click()
  const playlist = page.getByRole('region', { name: '播放列表内容' })
  await playlist.getByRole('link', { name: /本地演示\.mp4/ }).waitFor()
  await capture?.('preview-playlist')
  await page.getByRole('button', { name: '关闭播放列表', exact: true }).click()
  await playlist.waitFor({ state: 'hidden' })
  assert.deepEqual(await resizeErrors.jsonValue(), [], '开关播放列表不应触发 ResizeObserver 循环')

  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '打开字幕列表', exact: true }).click()
  const subtitlePanel = page.getByRole('complementary', { name: '字幕', exact: true })
  const uploadedSubtitle = subtitlePanel.getByRole('listitem').filter({ hasText: '网盘' })
  await uploadedSubtitle.getByRole('button', { name: '使用 本地演示', exact: true }).waitFor()
  await uploadedSubtitle.getByRole('button', { name: '查看 本地演示', exact: true }).click()
  const subtitlePreview = page.getByRole('complementary', { name: '字幕预览', exact: true })
  await subtitlePreview.getByText('这是本地生成的演示视频。', { exact: true }).waitFor()
  await subtitlePreview.getByRole('button', { name: '使用此字幕', exact: true }).click()
  await subtitlePreview.getByRole('button', { name: '使用中', exact: true }).waitFor()
  await capture?.('preview-subtitle-active')
  process.stdout.write('播放器115字幕来源可预览正文并成功启用通过。\n')
}

async function verifyPreferences(page, origin, capture) {
  await page.goto(`${origin}/`)
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '账号', exact: true }).click()
  await settings.getByText('本地演示账户', { exact: true }).waitFor()
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '浏览', exact: true }).click()
  await settings.getByRole('combobox', { name: '加载方式', exact: true }).selectOption('pagination')

  assert.equal(await settings.getByRole('region', { name: '长廊预览' }).count(), 0)
  const driveSection = settings.getByRole('region', { name: 'Space 列表', exact: true })
  const officialSection = settings.getByRole('region', { name: '115 原生列表', exact: true })
  assert.equal(await settings.getByRole('region', { name: '播放页', exact: true }).count(), 0, '浏览不再包含播放页开关')

  const driveAvatarToggle = driveSection.getByRole('switch', { name: '显示演员头像', exact: true })
  const officialMovieToggle = officialSection.getByRole('switch', { name: '显示影片资料', exact: true })
  const officialAvatarToggle = officialSection.getByRole('switch', { name: '显示演员头像', exact: true })

  assert.equal(await driveAvatarToggle.isChecked(), false, 'Space 列表默认关闭显示演员头像')
  assert.equal(await officialMovieToggle.isChecked(), false, '115 原生列表默认关闭显示影片资料')
  assert.equal(await officialAvatarToggle.isChecked(), false, '115 原生列表默认关闭显示演员头像')

  for (const [section, title, text] of [
    [driveSection, 'Space 列表显示演员头像帮助', '按文件夹名显示演员头像'],
    [officialSection, '115 原生列表显示影片资料帮助', '按文件名匹配影片信息（JavDB、JavBus）'],
    [officialSection, '115 原生列表显示演员头像帮助', '按文件夹名显示演员头像'],
  ]) {
    const helpBtn = section.getByRole('button', { name: title, exact: true })
    await helpBtn.click()
    const copy = page.getByRole('dialog', { name: title, exact: true }).locator('p')
    await copy.waitFor()
    assert.equal(await copy.textContent(), text, title)
    if (text.includes('\n'))
      assert.equal(await copy.evaluate(element => getComputedStyle(element).whiteSpace), 'pre-line', title)
    await helpBtn.click()
  }

  for (const toggle of [driveAvatarToggle, officialMovieToggle, officialAvatarToggle]) {
    await toggle.check()
    assert.ok(await toggle.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.getPropertyValue('--input-color').trim() === style.getPropertyValue('--color-primary').trim()
    }), '开启时开关应使用主题主色')
  }
  await capture?.('preferences-toggled')
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()

  await page.reload()
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '浏览', exact: true }).click()
  assert.equal(await driveAvatarToggle.isChecked(), true, '刷新后应保持 Space 列表演员头像开启')
  assert.equal(await officialMovieToggle.isChecked(), true, '刷新后应保持 115 原生列表显示影片资料开启')
  assert.equal(await officialAvatarToggle.isChecked(), true, '刷新后应保持 115 原生列表显示演员头像开启')
  await driveAvatarToggle.uncheck()
  await officialMovieToggle.uncheck()
  await officialAvatarToggle.uncheck()

  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await verifyLibrarySources(page, origin, capture)

  const viewport = page.viewportSize()
  assert.ok(viewport)
  await settings.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '导航菜单', exact: true })
  await drawer.getByRole('button', { name: '查看账号存储空间', exact: true }).click()
  const account = page.getByRole('dialog', { name: '账号', exact: true })
  await account.getByRole('region', { name: '网盘容量', exact: true }).getByText('剩余容量', { exact: true }).waitFor()
  assert.equal(await page.locator('dialog[open][aria-label="导航菜单"]').count(), 0, '打开账号页前应关闭导航菜单')
  await account.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await account.waitFor({ state: 'hidden' })
  await page.emulateMedia({ colorScheme: null })
  await page.setViewportSize(viewport)
  process.stdout.write('窄屏点击存储空间卡片后关闭导航菜单并直接打开账号页通过。\n')
  const browser = page.context().browser()
  const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    await touch.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await verifyLibrarySources(await touch.newPage(), origin, capture, { touch: true, theme: 'dark' })
  }
  finally {
    await touch.close()
  }
}

const MARQUEE_EDGES = ['left', 'top', 'right', 'bottom']

async function scrollDrive(page, target) {
  return page.evaluate(async (position) => {
    const scroller = document.querySelector('[data-app-drive-active="true"] [data-app-drive-scroll]')
    if (!(scroller instanceof HTMLElement))
      throw new TypeError('未找到当前目录滚动容器')
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    scroller.scrollTop = position === 'bottom' ? maxTop : position
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const { left, top, width } = scroller.getBoundingClientRect()
    return {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
      bounds: { left, top, width },
    }
  }, target)
}

async function switchDriveView(page, nextView) {
  const from = nextView === 'list' ? '卡片' : '列表'
  const to = nextView === 'list' ? '列表' : '卡片'
  await page.getByRole('button', { name: `切换视图，当前${from}`, exact: true }).click()
  await page.getByRole('menuitem', { name: to, exact: true }).click()
  await page.getByRole('button', { name: `切换视图，当前${to}`, exact: true }).waitFor()
  await page.locator(`[data-app-drive-active="true"] [data-view-type="${nextView}"]`).first().waitFor()
}

async function verifyMarqueeAt(page, { label, topOffset }) {
  const metrics = await scrollDrive(page, 'bottom')
  assert.ok(
    metrics.scrollTop >= metrics.clientHeight - 80,
    `${label} 应能滚动超过单屏高度，实际 scrollTop=${metrics.scrollTop}（scrollHeight=${metrics.scrollHeight}, clientHeight=${metrics.clientHeight}）`,
  )

  const rect = {
    left: Math.round(metrics.bounds.left + 6),
    top: Math.round(metrics.bounds.top + topOffset),
    right: Math.round(metrics.bounds.left + Math.min(444, metrics.bounds.width - 16)),
    bottom: Math.round(metrics.bounds.top + topOffset + 250),
  }

  let snapshot
  await page.mouse.move(rect.left, rect.top)
  await page.mouse.down()
  try {
    await page.mouse.move(rect.right, rect.bottom, { steps: 10 })
    snapshot = await page.evaluate(async (target) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const root = document.querySelector('[data-app-drive-active="true"]')
      const box = root?.querySelector('.ui-collection-selection-box')
      const visibleBox = box instanceof HTMLElement && getComputedStyle(box).display !== 'none'
        ? box.getBoundingClientRect()
        : null
      const expectedKeys = [...new Set(
        [...(root?.querySelectorAll('[data-ui-collection-selection-key]') ?? [])]
          .filter((node) => {
            const bounds = node.getBoundingClientRect()
            return bounds.left <= target.right
              && bounds.right >= target.left
              && bounds.top <= target.bottom
              && bounds.bottom >= target.top
          })
          .map(node => node.getAttribute('data-ui-collection-selection-key'))
          .filter(Boolean),
      )].sort()
      return {
        box: visibleBox
          ? {
              left: visibleBox.left,
              top: visibleBox.top,
              right: visibleBox.right,
              bottom: visibleBox.bottom,
            }
          : null,
        expectedKeys,
      }
    }, rect)
  }
  finally {
    await page.mouse.up()
  }

  const selectedKeys = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(resolve))
    return [...new Set(
      [...document.querySelectorAll('[data-app-drive-active="true"] [data-ui-collection-selection-key][data-checked="true"]')]
        .map(node => node.getAttribute('data-ui-collection-selection-key'))
        .filter(Boolean),
    )].sort()
  })

  const { box, expectedKeys } = snapshot
  assert.ok(box, `${label} 拖拽时应显示框选区域`)
  assert.ok(
    MARQUEE_EDGES.every(edge => Math.abs(box[edge] - rect[edge]) <= 4),
    `${label} 框选区域应匹配拖拽边界 [${MARQUEE_EDGES.map(edge => rect[edge]).join(', ')}]，实际 [${MARQUEE_EDGES.map(edge => box[edge]).join(', ')}]`,
  )
  assert.ok(expectedKeys.length > 0, `${label} 拖拽区域内应至少有一个可见文件`)
  assert.deepEqual(selectedKeys, expectedKeys, `${label} 滚动后框选命中的文件应与拖拽矩形相交的可见项一致`)

  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelectorAll('[data-app-drive-active="true"] [data-ui-collection-selection-key][data-checked="true"]').length === 0)
}

async function verifyOffscreenSelection(page) {
  const files = page.getByRole('list', { name: '文件列表', exact: true })
  for (const offset of [420, 'bottom']) {
    await scrollDrive(page, 0)
    await files.getByRole('button', { name: '更多操作：示例文档 001.txt' }).focus()
    await scrollDrive(page, offset)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    const checked = files.getByRole('checkbox', { checked: true })
    assert.deepEqual(await checked.evaluateAll(inputs => inputs.map(input => input.getAttribute('aria-label'))), ['选择 示例文档 002.txt'])
    await page.keyboard.press('Escape')
    await checked.waitFor({ state: 'hidden' })
  }
}

async function verifyScrolledMarquee(page) {
  await verifyMarqueeAt(page, { label: '卡片视图', topOffset: 250 })
  await switchDriveView(page, 'list')
  await verifyMarqueeAt(page, { label: '列表视图', topOffset: 200 })
  await verifyOffscreenSelection(page)
  await switchDriveView(page, 'card')
  await scrollDrive(page, 0)
  process.stdout.write('卡片和列表视图滚动后框选通过。\n')
}

async function verifyAll(page, context, origin, capture) {
  await verifyShortcuts(page, origin, capture)
  await verifyOrganizeFiles(page, origin, capture)
  await verifyPreferences(page, origin, capture)

  await page.getByRole('button', { name: '打开离线任务', exact: true }).click()
  const offline = page.getByRole('dialog', { name: '离线任务中心', exact: true })
  await offline.getByRole('article', { name: '下载中的演示任务.mp4', exact: true }).waitFor()
  await offline.getByRole('tab', { name: '已失败', exact: true }).click()
  await offline.getByRole('article', { name: '失败的演示任务.mp4', exact: true }).waitFor()
  await offline.getByRole('button', { name: '收起离线任务', exact: true }).click()

  await page.getByRole('button', { name: '打开上传任务', exact: true }).click()
  await page.getByRole('dialog', { name: '上传任务中心', exact: true }).getByRole('button', { name: '上传', exact: true }).click()
  const upload = page.getByRole('dialog', { name: '上传', exact: true })
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['本地冒烟上传内容'], '冒烟上传.txt', { type: 'text/plain' }))
    const gif = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), value => value.charCodeAt(0))
    data.items.add(new File([gif], '冒烟像素.gif', { type: 'image/gif' }))
    return data
  })
  await upload.getByRole('region', { name: '文件上传拖放区域', exact: true }).dispatchEvent('drop', { dataTransfer: transfer })
  await transfer.dispose()
  await upload.getByText('冒烟上传.txt', { exact: true }).waitFor()
  await upload.getByRole('button', { name: '上传（2）', exact: true }).click()
  const tasks = page.getByRole('dialog', { name: '上传任务中心', exact: true })
  await tasks.getByRole('tab', { name: /已完成/ }).click()
  await tasks.getByRole('button', { name: '展开 冒烟上传.txt 等 2 项', exact: true }).click()
  await tasks.getByText('冒烟上传.txt', { exact: true }).first().waitFor()
  await tasks.getByText('冒烟像素.gif', { exact: true }).first().waitFor()
  await tasks.getByRole('button', { name: '收起上传任务', exact: true }).click()
  await page.getByRole('link', { name: '冒烟上传.txt', exact: true }).waitFor()
  await page.getByRole('link', { name: '冒烟上传.txt', exact: true }).click({ button: 'right' })
  const delivered = readDelivery(context, page)
  await page.getByRole('menuitem', { name: '下载', exact: true }).click()
  const download = page.getByRole('dialog', { name: '下载文件', exact: true })
  await download.getByText('已开始下载', { exact: true }).waitFor()
  assert.equal(await delivered, '本地冒烟上传内容', '真实下载界面交付的文件内容应与上传内容相同')
  await download.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '退出多选', exact: true }).click()

  await page.getByText('冒烟像素.gif', { exact: true }).click()
  const uploadedPicture = page.getByRole('dialog').getByRole('img', { name: '冒烟像素.gif', exact: true })
  await uploadedPicture.waitFor()
  await uploadedPicture.evaluate(image => image.decode())
  assert.equal(await uploadedPicture.evaluate(image => image.naturalWidth), 1, '上传GIF应能真实解码')
  await page.keyboard.press('Escape')
  process.stdout.write('账户设置、模拟上传、浏览器下载原内容和GIF解码通过。\n')

  const beforeOffline = await readOfflineState(page)
  await page.getByRole('button', { name: '打开离线任务', exact: true }).click()
  await offline.getByRole('tab', { name: '全部', exact: true }).click()
  await offline.getByRole('button', { name: '新建下载', exact: true }).click()
  const addOffline = page.getByRole('dialog', { name: '离线下载', exact: true })
  const commaUrl = 'https://example.test/videos/episode-1,2.mp4'
  await addOffline.getByRole('textbox', { name: '下载链接', exact: true }).fill(commaUrl)
  await addOffline.getByRole('button', { name: '开始下载', exact: true }).click()
  await addOffline.waitFor({ state: 'hidden' })
  const afterOffline = await readOfflineState(page)
  const newTasks = afterOffline.tasks.filter(task => !beforeOffline.tasks.some(previous => previous.info_hash === task.info_hash))
  assert.equal(newTasks.length, 1, '含逗号URL应只生成一个离线任务')
  assert.equal(newTasks[0].url, commaUrl, '离线任务应完整保留URL')
  assert.equal(afterOffline.files.length - beforeOffline.files.length, 1, '含逗号URL应只生成一个文件')
  await offline.getByRole('article', { name: newTasks[0].name, exact: true }).waitFor()
  await offline.getByRole('button', { name: '收起离线任务', exact: true }).click()
  process.stdout.write('真实离线下载界面的逗号URL单任务通过。\n')

  await page.goto(`${origin}/#/drive/102`)
  await page.getByText('示例文档 001.txt', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('示例文档 001.txt', { exact: true }).waitFor()
  await verifyScrolledMarquee(page)

  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.getByRole('link', { name: '示例文档 031.txt', exact: true }).waitFor()
  await page.getByRole('button', { name: /^当前排序：/ }).click()
  await page.getByRole('radio', { name: '从大到小', exact: true }).click()
  await page.getByRole('link', { name: '示例文档 125.txt', exact: true }).waitFor()
  await page.getByRole('button', { name: '当前排序：从大到小', exact: true }).waitFor()
  assert.match(await page.getByRole('list', { name: '文件列表', exact: true }).getByRole('listitem').first().textContent(), /示例文档 125.txt/)
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  const search = page.getByRole('combobox', { name: '搜索文件', exact: true })
  await search.fill('示例文档 123')
  await search.press('Enter')
  await page.getByRole('link', { name: '示例文档 123.txt', exact: true }).waitFor()
  assert.equal(await page.getByRole('link', { name: '示例文档 125.txt', exact: true }).count(), 0)
  process.stdout.write('分页、排序和搜索通过。\n')

  await page.goto(`${origin}/#/tags`)
  await page.getByText('演示素材', { exact: true }).waitFor()
  await page.goto(`${origin}/#/drive/trash`)
  await page.getByText('已删除的演示文件.txt', { exact: true }).waitFor()

  await verifyPreviewMedia(page, origin, capture)

  await page.goto(`${origin}/?scenario=empty`)
  await page.getByText('暂无文件', { exact: true }).waitFor()
  await page.goto(`${origin}/?scenario=slow`)
  await page.getByText('欢迎使用本地演示.txt', { exact: true }).waitFor()
  await page.goto(`${origin}/?scenario=error`)
  await page.getByText('加载失败，请重试', { exact: true }).waitFor()
  await page.getByRole('button', { name: '重试', exact: true }).waitFor()
  await page.goto(`${origin}/?scenario=expired`)
  await page.waitForURL(/#\/login/)
  await page.getByRole('button', { name: '账号登录', exact: true }).click()
  await page.getByPlaceholder('115 账号或手机号', { exact: true }).fill('mock-account')
  await page.getByPlaceholder('登录密码', { exact: true }).fill('mock-password')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('link', { name: '欢迎使用本地演示.txt', exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.has('scenario'), false)
  process.stdout.write('本地模拟登录及重载通过。\n')
}

async function captureState(page, output, name) {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `${name}.aria.txt`), await page.locator('body').ariaSnapshot())
  await page.screenshot({ path: join(output, `${name}.png`), fullPage: true })
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'case': { type: 'string', default: 'all' },
      'output-dir': { type: 'string' },
    },
  })
  const scenario = values.case
  const scenarios = ['all', 'organize-files', 'preview-media', 'file-tabs', 'preferences', 'shortcut-sort', 'drive-keyboard', 'preview-shortcuts', 'recent-playback', 'library', 'library-hero', 'library-favorites', 'library-filters', 'library-matching', 'library-sidebar', 'library-stills', 'film-sources', 'film-rating-sources', 'offline-catalog', 'libredmm', 'film-refresh', 'film-credits', 'actor-aliases']
  if (positionals.length > 1 || !scenarios.includes(scenario))
    throw new Error(`用法：verify:mock [URL] [--case ${scenarios.join('|')}] [--output-dir PATH]`)

  const origin = new URL(positionals[0] ?? 'http://127.0.0.1:5261').origin
  const output = values['output-dir'] ?? fileURLToPath(new URL('../../../../output/playwright/', import.meta.url))
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
  let page
  try {
    const touchHero = scenario === 'library-hero'
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: touchHero, isMobile: touchHero })
    page = await context.newPage()
    const external = new Set()
    const errors = []
    context.on('request', (request) => {
      const url = new URL(request.url())
      if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== origin)
        external.add(`${request.method()} ${url.origin}${url.pathname}`)
    })
    page.on('pageerror', error => errors.push(error.message))
    const capture = values['output-dir'] ? (name, target = page) => captureState(target, output, name) : undefined

    switch (scenario) {
      case 'recent-playback':
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await verifyRecent(page, origin, capture)
        break
      case 'shortcut-sort':
        await verifyShortcuts(page, origin, capture)
        break
      case 'drive-keyboard':
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await verifyDriveKeyboard(page, origin, capture)
        break
      case 'preview-shortcuts':
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await verifyPreviewShortcuts(page, origin, capture)
        break
      case 'organize-files':
        await verifyOrganizeFiles(page, origin, capture)
        break
      case 'preview-media':
        await verifyPreviewMedia(page, origin, capture)
        break
      case 'file-tabs':
        await verifyFileTabs(page, origin, capture)
        break
      case 'preferences':
        await verifyPreferences(page, origin, capture)
        break
      case 'library':
        await verifyLibrary(page, context, origin, capture)
        break
      case 'library-hero':
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await verifyLibraryHero(page, context, origin, capture)
        break
      case 'library-favorites':
        await verifyLibraryFavorites(page, origin, capture)
        break
      case 'library-filters':
        await verifyLibraryFilters(page, origin, capture)
        break
      case 'library-matching':
        await verifyLibraryMatching(page, origin, capture)
        break
      case 'library-sidebar':
        await verifyLibrarySidebar(page, origin, capture)
        break
      case 'film-sources':
        await verifyFilmSources(page, origin, capture)
        break
      case 'film-rating-sources':
        await verifyFilmRatingSources(page, origin, capture)
        break
      case 'offline-catalog':
        await verifyOfflineCatalog(page, origin, capture)
        break
      case 'libredmm':
        await verifyLibreDmm(page, origin, capture)
        break
      case 'film-refresh':
        await verifyFilmRefresh(page, origin, capture)
        break
      case 'film-credits':
        await verifyFilmCredits(page, origin, capture)
        break
      case 'actor-aliases':
        await verifyActorAliases(page, origin, capture)
        break
      case 'library-stills':
        await verifyLibraryStills(page, origin, capture)
        break
      default:
        await verifyAll(page, context, origin, capture)
    }
    assert.deepEqual([...external], [], '所有网络资源应留在本地开发服务')
    assert.deepEqual(errors, [], '页面不应出现未处理异常')

    if (scenario === 'all')
      process.stdout.write('本地 mock 冒烟通过。文件操作、账户、任务、上传、目录、深链、标签、图片、NFO、字幕、视频和五种场景均已检查。\n')
    else
      process.stdout.write(`本地 mock ${scenario} 通过。\n`)
  }
  catch (error) {
    if (page)
      await captureState(page, output, 'mock-verify-error').catch(cause => console.error('无法保存失败现场', cause))
    throw error
  }
  finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
