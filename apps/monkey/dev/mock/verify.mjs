import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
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

async function verifyPreviewMedia(page, origin, capture) {
  await page.goto(`${origin}/#/drive/101`)
  await page.getByText('演示图片.svg', { exact: true }).click()
  const picture = page.getByRole('dialog').getByRole('img', { name: '演示图片.svg', exact: true })
  await picture.waitFor()
  await picture.evaluate(image => image.decode())
  assert(await picture.evaluate(image => image.complete && image.naturalWidth > 0), '图片应已解码')
  await capture?.('preview-image')
  const gallery = page.getByRole('dialog')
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
  await page.keyboard.press('Escape')
  process.stdout.write('图片预览已解码，缩略图间隙点击、触屏横滑和鼠标反向拖动均已切换到相邻图片。\n')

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
  const uploadedSubtitle = subtitlePanel.getByRole('listitem').filter({ hasText: '网盘字幕' })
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
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '显示与浏览', exact: true }).click()
  await settings.getByRole('combobox', { name: '加载方式', exact: true }).selectOption('pagination')

  assert.equal(await settings.getByRole('region', { name: '长廊预览' }).count(), 0)
  const driveSection = settings.getByRole('region', { name: '文件浏览', exact: true })
  const officialSection = settings.getByRole('region', { name: '官方文件浏览', exact: true })
  const playerSection = settings.getByRole('region', { name: '播放页', exact: true })

  const driveAvatarToggle = driveSection.getByRole('switch', { name: '预览演员头像', exact: true })
  const officialMovieToggle = officialSection.getByRole('switch', { name: '预览影片资料', exact: true })
  const officialAvatarToggle = officialSection.getByRole('switch', { name: '预览演员头像', exact: true })
  const playerMovieToggle = playerSection.getByRole('switch', { name: '展示影片信息', exact: true })

  assert.equal(await driveAvatarToggle.isChecked(), false, '文件浏览默认关闭预览演员头像')
  assert.equal(await officialMovieToggle.isChecked(), false, '官方文件浏览默认关闭预览影片资料')
  assert.equal(await officialAvatarToggle.isChecked(), false, '官方文件浏览默认关闭预览演员头像')
  assert.equal(await playerMovieToggle.isChecked(), true, '本地演示默认开启播放页展示影片信息')

  for (const [section, title, text] of [
    [driveSection, '文件浏览预览演员头像帮助', '根据文件夹名称预览演员头像'],
    [officialSection, '官方文件浏览预览影片资料帮助', '根据文件命名匹配影片信息\n支持：JavDB、JavBus'],
    [officialSection, '官方文件浏览预览演员头像帮助', '根据文件夹名称预览演员头像'],
    [playerSection, '播放页展示影片信息帮助', '优先显示同目录的同名 NFO，单视频目录也支持 movie.nfo。\n可按文件名匹配 JavDB、JavBus。启用 TMDB 后可按片名和年份或电影 ID 查询。\n配置后，StashDB 和 ThePornDB 优先按番号查询。没有番号或未匹配时，再按视频指纹查询。'],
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
  }
  await playerMovieToggle.uncheck()
  for (const toggle of [driveAvatarToggle, officialMovieToggle, officialAvatarToggle]) {
    assert.ok(await toggle.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.getPropertyValue('--input-color').trim() === style.getPropertyValue('--color-primary').trim()
    }), '开启时开关应使用主题主色')
  }
  await capture?.('preferences-toggled')
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()

  await page.reload()
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '显示与浏览', exact: true }).click()
  assert.equal(await driveAvatarToggle.isChecked(), true, '刷新后应保持文件浏览演员头像开启')
  assert.equal(await officialMovieToggle.isChecked(), true, '刷新后应保持官方预览影片资料开启')
  assert.equal(await officialAvatarToggle.isChecked(), true, '刷新后应保持官方预览演员头像开启')
  assert.equal(await playerMovieToggle.isChecked(), false, '刷新后应保持播放页展示影片信息关闭')
  await driveAvatarToggle.uncheck()
  await officialMovieToggle.uncheck()
  await officialAvatarToggle.uncheck()
  await playerMovieToggle.check()
  await settings.getByRole('button', { name: '影片外部源', exact: true }).click()
  const nfoRegion = settings.getByRole('region', { name: '优先读取本地 NFO', exact: true })
  assert.equal(await nfoRegion.getByRole('switch', { name: '启用本地 NFO' }).isChecked(), true, '优先读取本地 NFO 应默认开启')
  const order = settings.getByRole('region', { name: '在线来源顺序', exact: true })
  const selectCategory = async (label) => {
    await order.getByRole('radio', { name: label, exact: true }).click({ force: true })
  }
  const handle = (group, name) => order.getByRole('button', { name: new RegExp(`^${group}，${name}，第 \\d+ 位，拖动排序$`) })
  const toggle = name => order.getByRole('switch', { name: `长廊使用 ${name}` })
  const resetOrderBtn = order.getByRole('button', { name: '恢复全部默认排序', exact: true })

  await handle('电影', '豆瓣').waitFor()
  assert.equal(await order.getByRole('listitem').count(), 5, '电影组默认应展示 5 项已启用在线来源')
  assert.equal(await resetOrderBtn.isDisabled(), true, '四组均为默认顺序时「恢复全部默认排序」应禁用')
  assert.match(await order.getByRole('listitem').first().textContent() ?? '', /豆瓣.*推荐首选/)
  for (const site of ['豆瓣', 'Cinemeta', 'JustWatch', 'IMDb', 'Bangumi'])
    assert.equal(await toggle(site).isChecked(), true, `${site} 应默认开启`)

  // 切到动画组验证 Bangumi 第 1 位带「推荐首选」，AniList 带「跳过纯中文」
  await selectCategory('动画')
  await handle('动画', 'Bangumi').waitFor()
  assert.match(await order.getByRole('listitem').first().textContent() ?? '', /Bangumi.*推荐首选/)
  assert.match(await order.getByRole('listitem').nth(1).textContent() ?? '', /AniList.*跳过纯中文/)

  // 切回电影组测试鼠标拖拽排序 + 保留下方表单草稿 + 刷新持久化
  await selectCategory('电影')
  const originInput = settings.getByRole('region', { name: 'JavBus' }).getByRole('textbox')
  await originInput.fill('https://draft.example.test')
  await handle('电影', '豆瓣').scrollIntoViewIfNeeded()
  const first = await handle('电影', '豆瓣').boundingBox()
  const second = await handle('电影', 'Cinemeta').boundingBox()
  const x = first.x + first.width / 2
  await page.mouse.move(x, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(x, second.y + second.height * 0.7, { steps: 10 })
  await capture?.('gallery-sorting')
  await page.mouse.up()
  const itemAt = (index, name) => order.getByRole('listitem').nth(index).getByText(name, { exact: true }).waitFor()
  await itemAt(0, 'Cinemeta')
  await itemAt(1, '豆瓣')
  assert.equal(await resetOrderBtn.isEnabled(), true, '调序后「恢复全部默认排序」应启用')
  assert.doesNotMatch(await order.getByRole('listitem').first().textContent() ?? '', /推荐首选/, '首选移离第 1 位后应隐藏推荐首选徽章')
  assert.equal(await originInput.inputValue(), 'https://draft.example.test')
  await capture?.('gallery-sorted')

  await page.reload()
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  await settings.getByRole('button', { name: '影片外部源', exact: true }).click()
  await itemAt(0, 'Cinemeta')
  await handle('电影', '豆瓣').press('Alt+ArrowUp')
  await itemAt(0, '豆瓣')
  assert.equal(await resetOrderBtn.isDisabled(), true, '移回默认顺序后「恢复全部默认排序」应重新禁用')

  /** 验证未启用折叠区中的 TMDB「配置 API Key」与保存/清除/禁用态 */
  const tmdb = settings.getByRole('region', { name: 'TMDB', exact: true })
  const token = tmdb.getByLabel('API Read Access Token', { exact: true })
  const inactiveDetails = order.locator('details')
  await inactiveDetails.locator('summary').click()
  await inactiveDetails.getByRole('button', { name: '配置 API Key', exact: true }).waitFor()
  assert.equal(await token.getAttribute('type'), 'password')
  assert.equal(await token.getAttribute('placeholder'), 'API Read Access Token')
  await token.fill('mock-only')
  await tmdb.getByRole('button', { name: '保存', exact: true }).click()
  assert.equal(await token.inputValue(), '')
  await settings.getByText('API Read Access Token 已保存。', { exact: true }).waitFor()
  const tmdbToggle = inactiveDetails.getByRole('switch', { name: '长廊和播放器使用 TMDB' })
  assert.equal(await tmdbToggle.isEnabled(), true)
  assert.equal(await tmdbToggle.isChecked(), false)
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('mock-only')), false)
  await tmdb.getByRole('button', { name: '清除 API Read Access Token', exact: true }).click()
  await settings.getByText('API Read Access Token 已清除。', { exact: true }).waitFor()
  await inactiveDetails.getByRole('button', { name: '配置 API Key', exact: true }).waitFor()
  const thePornDB = settings.getByRole('region', { name: 'ThePornDB', exact: true })
  await thePornDB.getByText('未设置 API Key。', { exact: true }).waitFor()
  assert.equal(await thePornDB.getByLabel('API Key', { exact: true }).getAttribute('type'), 'password')
  await thePornDB.getByRole('button', { name: '测试连接' }).click()
  await settings.getByText('请先填写 API Key。', { exact: true }).waitFor()
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  process.stdout.write('偏好设置显示与浏览开关、帮助文案及刷新持久化通过。\n')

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
  await page.setViewportSize(viewport)
  process.stdout.write('窄屏点击存储空间卡片后关闭导航菜单并直接打开账号页通过。\n')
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
  await page.getByRole('button', { name: `切换布局，当前${from}`, exact: true }).click()
  await page.getByRole('menuitem', { name: to, exact: true }).click()
  await page.getByRole('button', { name: `切换布局，当前${to}`, exact: true }).waitFor()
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
  await download.getByText('已交给浏览器', { exact: true }).waitFor()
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
  await page.getByRole('radio', { name: '最大优先', exact: true }).click()
  await page.getByRole('link', { name: '示例文档 125.txt', exact: true }).waitFor()
  await page.getByRole('button', { name: '当前排序：最大优先', exact: true }).waitFor()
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
  await page.getByText('暂时无法加载文件，请稍后重试', { exact: true }).waitFor()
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
  const scenarios = ['all', 'organize-files', 'preview-media', 'preferences', 'shortcut-sort', 'recent-playback']
  if (positionals.length > 1 || !scenarios.includes(scenario))
    throw new Error(`用法：verify:mock [URL] [--case ${scenarios.join('|')}] [--output-dir PATH]`)

  const origin = new URL(positionals[0] ?? 'http://127.0.0.1:5261').origin
  const output = values['output-dir'] ?? fileURLToPath(new URL('../../../../output/playwright/', import.meta.url))
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
  let page
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    page = await context.newPage()
    const external = new Set()
    const errors = []
    context.on('request', (request) => {
      const url = new URL(request.url())
      if (!['blob:', 'data:'].includes(url.protocol) && url.origin !== origin)
        external.add(`${request.method()} ${url.origin}${url.pathname}`)
    })
    page.on('pageerror', error => errors.push(error.message))
    const capture = values['output-dir'] ? name => captureState(page, output, name) : undefined

    switch (scenario) {
      case 'recent-playback':
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await verifyRecent(page, origin, capture)
        break
      case 'shortcut-sort':
        await verifyShortcuts(page, origin, capture)
        break
      case 'organize-files':
        await verifyOrganizeFiles(page, origin, capture)
        break
      case 'preview-media':
        await verifyPreviewMedia(page, origin, capture)
        break
      case 'preferences':
        await verifyPreferences(page, origin, capture)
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
