import assert from 'node:assert/strict'

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function scrollToEdge(page, bottom) {
  const scroll = page.locator('[data-app-drive-active=true] [data-recent-scroll]')
  for (let i = 0; i < 3; i++) {
    await scroll.evaluate((element, end) => element.scrollTop = end ? element.scrollHeight : 0, bottom)
    await settle(page)
  }
}

async function verifySelection(page, first, second) {
  await settle(page)
  const start = await first.boundingBox()
  const end = await second.boundingBox()
  const position = () => first.locator('[data-video-progress]').boundingBox()
  const before = await position()
  await page.mouse.move(start.x + 5, start.y - 6)
  await page.mouse.down()
  try {
    await page.mouse.move(end.x + end.width / 2, end.y + 40, { steps: 6 })
    await second.locator('input:checked').waitFor()
    await settle(page)
    assert.deepEqual(await position(), before, '框选时进度条不应移位')
  }
  finally {
    await page.mouse.up()
  }
  await first.click({ button: 'right', position: { x: 52, y: 18 } })
  const menu = page.getByRole('menu')
  await menu.waitFor()
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['取消收藏', '评分', '打标签', '删除播放记录', '删除文件'])
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('[data-recent-event] input:checked').count(), 2)
  await page.getByRole('button', { name: '退出多选', exact: true }).click()
  await settle(page)
  assert.deepEqual(await position(), before)
}

async function verifyRecentViewport(page) {
  const original = page.viewportSize()
  for (const size of [{ width: 390, height: 844 }, { width: 830, height: 570 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(size)
    const tasks = size.width === 390 ? '打开任务' : '打开离线任务'
    await page.getByRole('button', { name: tasks, exact: true }).waitFor()
    const dock = page.locator('[data-app-drive-active=true] [data-ui-floating-dock]')
    await dock.getByRole('button', { name: '下一页' }).waitFor()
    await dock.getByRole('combobox', { name: '每页数量' }).waitFor()
    await scrollToEdge(page, true)
    await page.locator('[data-recent-event="98971"]').waitFor()
    const issues = await dock.evaluate(async (bar) => {
      await Promise.all(bar.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
      const scroll = bar.closest('[data-app-drive-active=true]').querySelector('[data-recent-scroll]')
      const area = scroll.getBoundingClientRect()
      const failed = []
      if (Math.abs(area.bottom - window.innerHeight) > 1)
        failed.push('滚动区域未延伸至视口底部')
      const entry = document.querySelector('[data-app-task-entry]')
      if (getComputedStyle(entry).flexDirection !== 'column')
        failed.push('右下角任务入口不是普通盘的竖排布局')
      const mobileMenu = document.querySelector('[data-ui-mobile-sider-trigger]')?.getBoundingClientRect()
      const tasks = entry.getBoundingClientRect()
      if (mobileMenu?.width && mobileMenu.top > area.height / 2
        && (Math.abs(mobileMenu.right - tasks.right) > 2 || mobileMenu.top < tasks.bottom)) {
        failed.push('手机菜单与任务入口未在右下方对齐')
      }
      const last = [...scroll.querySelectorAll('[data-recent-event]')].at(-1).getBoundingClientRect()
      if (last.bottom > bar.getBoundingClientRect().top)
        failed.push('滚到底部后末条记录仍被分页条遮挡')
      const targets = [
        bar,
        ...bar.querySelectorAll('button, input, select'),
        ...document.querySelectorAll('[data-app-task-entry] button, [data-ui-mobile-sider-trigger]'),
      ]
      for (const target of targets) {
        if (!target.getClientRects().length)
          continue
        const rect = target.getBoundingClientRect()
        const name = target === bar ? '分页浮条' : target.getAttribute('aria-label') || target.textContent.trim()
        if (rect.left < 0 || rect.right > window.innerWidth || rect.bottom > area.bottom + 1)
          failed.push(`${name}超出视口`)
        const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        if (target !== bar && !target.disabled && !target.contains(center))
          failed.push(`${name}中心无法点按`)
      }
      return failed
    })
    await scrollToEdge(page, false)
    assert.deepEqual(issues, [], `${size.width} × ${size.height} 下浮动控件须能点按且保留完整滚动区域`)
  }
  await page.setViewportSize(original)
}

async function verifyGalleryCover(page, row) {
  const { promise, resolve } = Promise.withResolvers()
  await page.route('**/mock-recent-6.m3u8', async (route) => {
    await promise
    await route.fulfill({ status: 503 })
  })
  const measure = () => row.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const rect = selector => element.querySelector(selector)?.getBoundingClientRect()
    const cover = rect('.gallery-cover')
    const icon = rect('[data-file-kind]')
    return {
      cover: cover.y - box.y,
      height: cover.height,
      name: rect('[data-gallery-name]').y - box.y,
      facts: rect('.gallery-file .gallery-facts').y - box.y,
      centered: Math.abs(cover.y + cover.height / 2 - box.y - box.height / 2) < 1,
      iconCentered: Math.abs(icon.x + icon.width / 2 - cover.x - cover.width / 2) < 1
        && Math.abs(icon.y + icon.height / 2 - cover.y - cover.height / 2) < 1,
      clipped: rect('[data-gallery-strip]')?.bottom > box.bottom,
    }
  })
  try {
    await page.getByRole('button', { name: /切换视图，当前/ }).click()
    await page.getByRole('menuitem', { name: '长廊', exact: true }).click()
    await row.locator('.gallery-cover').scrollIntoViewIfNeeded()
    await row.locator('[data-gallery-strip] .skeleton').first().waitFor()
    const before = await measure()
    assert(before.centered && before.iconCentered, '封面应在行内垂直居中，图标应在封面中央')
    assert(!before.clipped, '图带骨架应完整显示')
    resolve()
    await row.locator('[data-gallery-strip]').waitFor({ state: 'detached' })
    assert.deepEqual(await measure(), before, '截帧失败后封面和已有文字应保持原位')
  }
  finally {
    resolve()
    await page.unroute('**/mock-recent-6.m3u8')
  }

  await page.route('**/mock-recent-6.m3u8', route => route.fulfill({
    body: '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\n/mock-assets/liquid-spectrum-360p.m3u8\n',
  }), { times: 1 })
  const warning = row.getByRole('button', { name: /错误详情/ })
  await warning.click()
  const details = page.getByRole('dialog', { name: '长廊错误详情' })
  await details.getByRole('button', { name: '取消' }).click()
  await warning.click()
  await details.getByRole('button', { name: '重置' }).click()
  const frames = row.locator('[data-gallery-picture]')
  await frames.nth(1).waitFor()
  const labels = row.locator('[data-gallery-picture] time:visible')
  assert.equal(await labels.count(), 0)
  for (const index of [0, 1]) {
    const frame = frames.nth(index)
    await frame.hover()
    assert.equal(await labels.count(), 1)
    assert(await frame.locator('time').isVisible())
  }
  await row.locator('[data-gallery-name]').hover()
  assert.equal(await labels.count(), 0)
}

async function verifyRecentVideoLinks(page, origin, row) {
  const directory = page.url()
  const destination = `${origin}/#/video/mock-recent-0`
  const switcher = page.getByRole('button', { name: /切换视图，当前/ })
  async function selectView(label) {
    if (await switcher.getAttribute('aria-label') !== `切换视图，当前${label}`) {
      await switcher.click()
      await page.getByRole('menuitem', { name: label, exact: true }).click()
    }
  }

  for (const [index, label] of ['卡片', '列表', '长廊'].entries()) {
    await selectView(label)
    await row.scrollIntoViewIfNeeded()
    const bounds = await row.boundingBox()
    const cover = await row.locator('.recent-poster, .gallery-cover').boundingBox()
    const title = await row.locator('.recent-name, [data-gallery-name]').boundingBox()
    assert(bounds && cover && title)
    const points = [
      { x: cover.x + cover.width / 2, y: cover.y + cover.height / 2 },
      { x: title.x + Math.min(title.width / 2, 24), y: title.y + title.height / 2 },
      // 列表底色延伸到滚动条下面，保留滚动条自己的鼠标操作。
      { x: bounds.x + bounds.width - 20, y: bounds.y + bounds.height - 4 },
    ]
    for (const point of points) {
      const actual = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.href, point)
      assert.equal(actual, destination, `${label}的封面、标题和留白应指向当前视频`)
    }
    const { x, y } = points[index]
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      page.mouse.click(x, y, { button: 'middle' }),
    ])
    try {
      await tab.waitForURL(destination)
      await tab.locator('video').first().waitFor()
      assert.equal(page.url(), directory)
      await row.waitFor()
    }
    finally {
      await tab.close()
      await page.bringToFront()
    }
  }
  await selectView('卡片')
}

export async function verifyRecent(page, origin, capture) {
  page.setDefaultTimeout(12_000)
  const button = name => page.getByRole('button', { name, exact: true })
  const item = id => page.locator(`[data-app-drive-active=true] [data-recent-event="${99000 - id}"]`)
  const click = (id, action) => item(id).locator(`[data-recent-action="${action}"]`).first().click()
  const video = page.locator('video').first()
  const ready = () => page.waitForFunction(() => {
    const element = document.querySelector('video')
    return element?.readyState >= 2 && element.duration === 34
  })
  await page.goto(origin)
  await page.getByRole('link', { name: '欢迎使用本地演示.txt' }).waitFor()
  assert.equal(await page.locator('[data-recent-event]').count(), 0)
  assert.equal(await page.evaluate(async () => (await import('/state.ts')).world.history.size), 0)
  await page.getByRole('link', { name: '最近播放', exact: true }).click()
  await item(0).waitFor()
  assert.equal(await button('返回上一页').count(), 0, '从侧栏进入最近播放时，标题左侧不应有返回按钮')
  await page.getByText('今天', { exact: true }).waitFor()
  await page.getByText('昨天', { exact: true }).waitFor()
  await page.locator('[data-file-list-total="30"]').waitFor()
  await item(0).locator('[data-video-progress]').waitFor()
  assert.doesNotMatch(await item(0).textContent(), /继续|00:34|00:08/)
  assert.equal(await item(0).locator('.app-font-file-size').textContent(), '15 MB')
  assert.equal(await item(7).locator('.app-font-file-size').count(), 0)
  assert.equal(await item(7).locator('a[href*="/video/"]').count(), 0)
  await verifyRecentVideoLinks(page, origin, item(0))
  await capture?.('recent-first')
  const progress = () => page.evaluate(async () => (await import('/state.ts')).world.history.get('mock-recent-0'))
  const initialProgress = await progress()
  await item(0).locator('[data-video-preview-control]').waitFor({ state: 'attached' })
  await item(0).locator('.recent-poster').hover()
  await item(0).locator('[data-video-quick-preview=ready]').waitFor()
  await ready()
  assert(await item(0).locator('video').evaluate(element => !element.paused && element.muted && element.videoWidth > 0))
  assert(await item(0).getByRole('slider', { name: /快览进度/ }).isVisible())
  assert(await item(0).locator('.recent-more').isHidden())
  await capture?.('recent-preview')
  await page.getByText('今天', { exact: true }).hover()
  await item(0).locator('[data-video-quick-preview=idle]').waitFor()
  await item(0).locator('video').waitFor({ state: 'detached' })
  assert.equal(await progress(), initialProgress, '快览不应改写观看进度')
  await item(0).locator('.recent-name').hover()
  await item(0).locator('.recent-more').waitFor()
  await verifySelection(page, item(0), item(1))
  const originalSize = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  await verifySelection(page, item(0), item(1))
  await page.setViewportSize(originalSize)
  const last = item(29)
  assert.equal(await last.locator('[data-video-cover] img').count(), 0)
  await page.evaluate(async () => {
    const { world } = await import('/state.ts')
    world.byPickcode('mock-recent-29').video.hls = { url: '/mock-assets/liquid-spectrum-360p.m3u8', quality: 360 }
  })
  await page.route('**/liquid-spectrum-360p.m3u8', route => route.fulfill({ status: 503 }), { times: 1 })
  await scrollToEdge(page, true)
  const coverError = last.locator('button[data-video-cover-error]')
  await coverError.waitFor()
  const poster = last.locator('.recent-poster')
  const bounds = await poster.boundingBox()
  const retry = await coverError.boundingBox()
  const right = bounds.x + bounds.width - retry.x - retry.width
  const bottom = bounds.y + bounds.height - retry.y - retry.height
  assert(Math.abs(right) < 8 && bottom >= 3 && bottom < 8, '封面错误按钮应在右下角并避开底部进度条')
  assert.equal(await poster.locator('.recent-length').count(), 0)
  await coverError.click()
  await button('重试加载').click()
  const frame = last.locator('[data-video-cover] img')
  await frame.waitFor()
  await frame.evaluate(image => image.decode())
  assert(await frame.evaluate(image => image.src.startsWith('blob:') && image.naturalWidth > 0))
  assert.equal(await video.count(), 0)
  await scrollToEdge(page, false)
  await verifyRecentViewport(page)
  await button('切换视图，当前卡片').click()
  await page.getByRole('menuitem', { name: '列表', exact: true }).click()
  await page.locator('[data-file-list-total="30"]').waitFor()
  await item(0).locator('[data-video-progress]').waitFor()
  assert.equal(await page.locator('[data-recent-event] [data-video-quick-preview]').count(), 0)
  assert.doesNotMatch(await item(0).textContent(), /继续|00:34|00:08/)
  assert.equal(await item(0).locator('.app-font-file-size').textContent(), '15 MB')
  assert.match(await item(0).locator('.recent-time').textContent(), /^\d{2}:\d{2}$/)
  assert.equal(await item(3).locator('.recent-length').count(), 0)
  await verifySelection(page, item(0), item(1))
  await page.mouse.move(0, 0)
  await settle(page)
  const background = row => row.evaluate(element => getComputedStyle(element).backgroundColor)
  const odd = await background(item(0))
  const even = await background(item(1))
  assert.notEqual(odd, even, '相邻行应有交替底色')
  assert.equal(await background(item(4)), odd)
  assert.equal(await background(item(5)), even, '日期标题不应打断斑马纹')
  await item(1).hover({ position: { x: 4, y: 24 } })
  assert.notEqual(await background(item(1)), even, '行边缘也应触发悬停高亮')
  const fitsScroll = row => row.evaluate((element) => {
    const scroll = element.closest('[data-recent-scroll]')
    const rect = element.getBoundingClientRect()
    return rect.left === scroll.getBoundingClientRect().left && rect.width === scroll.clientWidth
  })
  assert(await fitsScroll(item(1)), '高亮应延伸到滚动区域两侧')
  const columns = row => row.evaluate(element =>
    ['.recent-poster', '.recent-name', '.app-font-file-size', '.recent-time', '.recent-more'].map((selector) => {
      const rect = element.querySelector(selector).getBoundingClientRect()
      return Math.round(selector === '.recent-name' ? rect.left : rect.right)
    }))
  const firstColumns = await columns(item(0))
  await scrollToEdge(page, true)
  assert.deepEqual(await columns(last), firstColumns, '末行与首行的图标、文件名、大小、时间、菜单应对齐')
  await scrollToEdge(page, false)
  await capture?.('recent-list')
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.locator('.recent-list .recent-meta').evaluateAll(elements =>
    elements.some(element => element.scrollWidth > element.clientWidth + 1))
  assert(!overflow, '窄屏列表应保留时间和文件大小并自然换行')
  assert(await fitsScroll(item(0)), '窄屏列表底色应延伸到滚动区域两侧')
  await capture?.('recent-list-mobile')
  await page.setViewportSize({ width: 320, height: 844 })
  await scrollToEdge(page, true)
  const size = await last.locator('.app-font-file-size').boundingBox()
  const time = await last.locator('.recent-time').boundingBox()
  assert(size.x + size.width <= time.x && time.x + time.width <= 320, '窄屏末行的大小与观看时间应对齐')
  await scrollToEdge(page, false)
  await page.setViewportSize(originalSize)
  await button('切换视图，当前列表').click()
  await page.getByRole('menuitem', { name: '卡片', exact: true }).click()
  await button('下一页').click()
  await page.getByText('接上页', { exact: true }).waitFor()
  await item(30).waitFor()
  await capture?.('recent-second')

  await scrollToEdge(page, true)
  await item(50).locator('.recent-name').evaluate(el => el.scrollIntoView({ block: 'center' }))
  const top = () => page.locator('[data-app-drive-active=true] [data-recent-scroll]').evaluate(element => element.scrollTop)
  const before = await top()
  assert(before > 0)
  await button('搜索').click()
  await button('搜索范围：最近播放').waitFor()
  const input = page.getByRole('combobox', { name: '搜索文件' })
  await input.fill('星轨')
  await input.press('Enter')
  await item(12).waitFor()
  assert(await button('返回上一页').isVisible(), '最近播放的搜索结果应保留返回按钮')
  assert.equal(await page.getByRole('article', { name: '星轨.mp4', exact: true }).count(), 2)
  assert.equal(decodeURIComponent(page.url()).includes('星轨'), false)
  await capture?.('recent-search')
  await page.goBack()
  await item(50).waitFor()
  assert(Math.abs(await top() - before) < 2)
  await page.evaluate(async () => {
    const { world } = await import('/state.ts')
    world.history.set('mock-recent-50', 7)
  })
  await click(50, 'prompt')
  await ready()
  await page.getByRole('button', { name: /恢复到/ }).click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 7)
  await video.evaluate(element => element.pause())
  const restored = await video.evaluate(element => element.currentTime)
  assert(restored >= 7 && restored < 10, `应使用新断点 7，实际 ${restored}`)
  await capture?.('recent-restored')
  const track = page.getByRole('slider', { name: '播放进度' })
  await track.waitFor()
  const rect = await track.boundingBox()
  assert(rect)
  await page.mouse.move(rect.x + rect.width * 0.2, rect.y + rect.height / 2)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * 0.55, rect.y + rect.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(() => {
    const element = document.querySelector('video')
    return !element.seeking && element.currentTime > 16 && element.currentTime < 21
  })
  await capture?.('recent-seek')
  await button('返回').click()
  await item(50).waitFor()
  await page.waitForFunction(() => document.activeElement?.closest('[data-recent-event]')?.dataset.recentEvent === '98950')
  assert(Math.abs(await top() - before) < 2)
  await page.waitForFunction(async () => {
    const { world } = await import('/state.ts')
    return world.history.get('mock-recent-50') >= 16
  })
  await capture?.('recent-back')
  await click(50, 'prompt')
  await ready()
  await page.getByRole('button', { name: /恢复到/ }).click()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 16)
  await page.goBack()
  await item(50).waitFor()
  assert(Math.abs(await top() - before) < 2)
  await button('上一页').click()
  await item(0).waitFor()
  await click(0, 'prompt')
  await ready()
  await page.getByRole('button', { name: /恢复到/ }).waitFor()
  await capture?.('recent-manual')
  await page.goBack()
  await item(1).waitFor()
  await click(1, 'prompt')
  await ready()
  assert(await video.evaluate(element => element.currentTime) < 4)
  assert.equal(await page.getByRole('button', { name: /恢复到/ }).count(), 0)
  await capture?.('recent-replay')
  await page.goBack()
  await item(1).waitFor()

  for (const [scenario, text] of [
    ['disabled', '已关闭'],
    ['hidden', '已隐藏'],
    ['unknown', '隐私设置'],
    ['expired', '登录已失效'],
    ['limited', '过于频繁'],
    ['denied', '无权查看'],
  ]) {
    await page.goto(`${origin}/?recent=${scenario}#/drive/recent`)
    await page.getByText(text, { exact: false }).first().waitFor()
    assert.equal(await page.locator('[data-recent-event]').count(), 0)
    await capture?.(`recent-${scenario}`)
  }
  await page.goto(`${origin}/?recent=page-error#/drive/recent`)
  await item(0).waitFor()
  await button('下一页').click()
  await page.getByText(/加载下一页失败/).waitFor()
  assert(await item(0).isVisible())
  await capture?.('recent-retry')
  await button('重试').click()
  await item(30).waitFor()
  await capture?.('recent-retried')

  await page.addInitScript(() => performance.setResourceTimingBufferSize(4000))
  await page.goto(`${origin}/?recent=locate#/drive/recent`)
  await item(0).waitFor()
  await page.evaluate(async () => {
    const { world } = await import('/state.ts')
    const file = world.get('700')
    file.name = '改名后搬家.mp4'
    file.parentId = '601'
    for (let i = 0; i < 34; i++)
      world.addFolder('601', `虚构目录 ${i}`)
  })
  await item(0).locator('.recent-name').hover()
  await click(0, 'more')
  const singleMenu = page.getByRole('menu')
  await singleMenu.waitFor()
  assert.deepEqual(await singleMenu.getByRole('menuitem').allTextContents(), ['打开所在文件夹', '取消收藏', '评分', '打标签', '文件信息', '删除播放记录', '删除文件'])
  await singleMenu.getByRole('menuitem', { name: '打开所在文件夹', exact: true }).click()
  const located = page.locator('[data-located]')
  await located.waitFor()
  assert.match(await located.textContent(), /改名后搬家/)
  assert.match(page.url(), /drive\/601\?.*locate=700/)
  assert.match(page.url(), /page=2/)
  await capture?.('recent-located')
  await page.goBack()
  await item(0).waitFor()
  await page.evaluate(async () => {
    /** Vite 热更新会给模块 URL 加时间戳，直接导入裸路径会创建另一份客户端。 */
    const client = performance.getEntriesByType('resource')
      .find(({ name }) => name.split('?')[0] === `${location.origin}/drive115Instance.ts`)
    if (!client)
      throw new Error('找不到页面加载的本地模拟客户端')
    const { drive115 } = await import(client.name)
    drive115.user.getUserAq = async () => ({ state: true, data: { uid: 200000002 } })
    window.dispatchEvent(new Event('focus'))
  })
  await page.getByText(/账号已切换/).waitFor()
  assert.equal(await page.locator('[data-recent-event], [data-located]').count(), 0)
  await capture?.('recent-account-changed')

  await page.goto(`${origin}/?recent=verify#/drive/recent`)
  await item(0).waitFor()
  await item(3).waitFor()
  await item(6).waitFor()
  assert.equal(await button('继续核验').count(), 0)
  await page.locator('[data-file-list-total="30"]').waitFor()
  await item(0).locator('[data-video-progress]').waitFor()
  await capture?.('recent-verified')
  await verifyGalleryCover(page, item(6))
}
