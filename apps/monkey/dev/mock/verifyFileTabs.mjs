import assert from 'node:assert/strict'
import process from 'node:process'

export async function verifyFileTabs(page, origin, capture) {
  const context = page.context()
  const files = page.locator('[data-app-drive-active=true]').getByRole('list', { name: '文件列表', exact: true })
  const viewButton = page.getByRole('button', { name: /切换视图，当前/ })
  const filename = name => page.locator(`[title=${JSON.stringify(name)}]`)
  const item = name => files.getByRole('listitem').filter({ has: filename(name) })
  const inTab = (tab, name) => tab.locator(`[data-app-drive-active=true] [title=${JSON.stringify(name)}]`)

  async function view(label) {
    const name = `切换视图，当前${label}`
    if (await viewButton.getAttribute('aria-label') !== name) {
      await viewButton.click()
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      await page.getByRole('button', { name, exact: true }).waitFor()
    }
  }

  async function point(target, x = 0.5, y = 0.5) {
    await target.scrollIntoViewIfNeeded()
    const bounds = await target.boundingBox()
    assert(bounds)
    return { x: bounds.x + bounds.width * x, y: bounds.y + bounds.height * y }
  }

  async function expectHit(at, destination) {
    const href = new URL(destination, origin).href
    await page.mouse.move(at.x, at.y)
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.href, at)
    assert.equal(hit, href, `坐标 (${at.x}, ${at.y}) 应命中 ${destination}`)
    return href
  }

  async function openTab(at, destination, check, shot) {
    const before = page.url()
    const href = await expectHit(at, destination)
    const [opened] = await Promise.all([
      context.waitForEvent('page', { timeout: 20_000 }),
      page.mouse.click(at.x, at.y, { button: 'middle' }),
    ])
    try {
      await opened.waitForURL(href)
      assert.equal(page.url(), before)
      assert.equal(await page.locator('[data-app-drive-preview-drawer]:visible, .app-image-preview:visible').count(), 0)
      await check?.(opened)
      if (shot)
        await capture?.(shot, opened)
    }
    catch (error) {
      await capture?.('file-tab-error', opened)
      throw error
    }
    finally {
      await opened.close()
      await page.bringToFront()
    }
  }

  async function noTab(at) {
    const before = page.url()
    await page.mouse.move(at.x, at.y)
    const [opened] = await Promise.all([
      context.waitForEvent('page', { timeout: 500 }).catch(() => undefined),
      page.mouse.click(at.x, at.y, { button: 'middle' }),
    ])
    assert.equal(opened, undefined)
    assert.equal(page.url(), before)
  }

  for (const label of ['卡片', '列表', '长廊']) {
    await page.goto(`${origin}/#/drive/0`)
    await view(label)
    const folder = item('图片')
    const destination = '/#/drive/101'
    const checkFolder = opened => inTab(opened, '演示图片.svg').waitFor()
    await expectHit(await point(folder.getByText('图片', { exact: true })), destination)
    const icon = await point(folder.locator('[data-file-kind="folder"]').first())
    const edge = await point(folder, 0.02, 0.85)
    const blank = await point(folder, 0.91, 0.77)
    for (const at of [icon, edge, blank])
      await expectHit(at, destination)
    if (label !== '卡片') {
      const cover = folder.locator('.file-item-linked-cover')
      const end = await point(cover, 1)
      await expectHit({ x: end.x + 5, y: end.y }, destination)
    }
    await openTab({ 卡片: icon, 列表: edge, 长廊: blank }[label], destination, checkFolder)
    await expectHit(await point(item('音频'), 0.81, 0.73), '/#/drive/104')

    const more = folder.getByRole('button', { name: '更多操作：图片', exact: true })
    await folder.hover()
    await noTab(await point(more))
    await more.click()
    await page.getByRole('menu', { name: '文件操作', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '退出多选', exact: true }).click()
    await folder.hover()
    const checkbox = folder.getByRole('checkbox', { name: '选择 图片', exact: true })
    await noTab(await point(checkbox))
    assert.equal(await checkbox.isChecked(), false)
    await checkbox.check()
    await noTab(await point(folder.getByText('图片', { exact: true })))
    await noTab(await point(folder, 0.91, 0.77))
    await checkbox.uncheck()
    await folder.getByText('图片', { exact: true }).click()
    await page.waitForURL(`${origin}/#/drive/101`)
    await filename('演示图片.svg').waitFor()
  }

  await view('列表')
  await openTab(await point(item('横向图片.jpg'), 0.62, 0.6), '/#/drive/101?locate=218&focus=1&preview=1', async (opened) => {
    const photo = opened.getByRole('dialog').getByRole('img', { name: '横向图片.jpg', exact: true })
    await photo.waitFor()
    await photo.evaluate(img => img.decode())
    await opened.reload()
    await photo.waitFor()
  }, 'middle-click-photo')

  await page.goto(`${origin}/#/drive/search/0?keyword=演示图片`)
  const result = item('演示图片.svg')
  await noTab(await point(result.getByRole('button', { name: '打开所在文件夹：演示图片.svg', exact: true })))
  await noTab(await point(result.locator('button[data-file-tag]').first()))
  await openTab(await point(result, 0.61, 0.5), '/#/drive/101?locate=202&focus=1&preview=1', opened =>
    opened.getByRole('dialog').getByRole('img', { name: '演示图片.svg', exact: true }).waitFor())
  await page.goto(`${origin}/#/drive/0?tags=1`)
  await openTab(await point(item('演示图片.svg'), 0.63, 0.63), '/#/drive/101?locate=202&focus=1&preview=1', opened =>
    opened.getByRole('dialog').getByRole('img', { name: '演示图片.svg', exact: true }).waitFor())
  await page.goto(`${origin}/#/drive/star`)
  await openTab(await point(item('本地演示.mp4'), 0.68, 0.62), '/#/video/mock-video', opened =>
    opened.locator('video').first().waitFor({ state: 'attached' }))

  await page.goto(`${origin}/#/drive/103`)
  await view('长廊')
  await openTab(await point(item('潮汐来信.nfo').getByRole('button', { name: '潮汐来信.nfo', exact: true })), '/#/drive/103?locate=206&focus=1&preview=1', opened =>
    opened.getByRole('complementary', { name: 'NFO 预览', exact: true }).getByText(/灯塔即将停用/).waitFor(), 'middle-click-nfo')
  await openTab(await point(item('多格式演示.vtt'), 0.86, 0.86), '/#/drive/103?locate=223&focus=1&preview=1', opened =>
    opened.getByText('这是本地 WebVTT 字幕。', { exact: true }).waitFor())
  await openTab(await point(item('潮汐来信.mp4').getByRole('link', { name: '潮汐来信.mp4', exact: true })), '/#/video/mock-tide', opened =>
    opened.locator('video').first().waitFor({ state: 'attached' }))

  await page.goto(`${origin}/#/drive/0`)
  await view('卡片')
  await openTab(await point(item('欢迎使用本地演示.txt'), 0.78, 0.85), '/mock-assets/readme.txt', opened =>
    opened.getByText(/115Master/).waitFor())

  for (const [cid, id, name, action] of [
    ['104', '213', '合成提示音.mp3', '下载'],
    ['105', '231', '未知格式.bin', '下载'],
    ['106', '228', '演示素材包.zip', '解压缩'],
  ]) {
    await page.goto(`${origin}/#/drive/${cid}`)
    await openTab(await point(item(name), 0.12, 0.19), `/#/drive/${cid}?locate=${id}&focus=1`, async (opened) => {
      const located = opened.locator('[data-app-drive-active=true] [data-located=true]')
      await located.getByRole('link', { name, exact: true }).waitFor()
      assert.equal(await opened.getByRole('dialog').count(), 0)
      await located.hover()
      await located.getByRole('button', { name: `更多操作：${name}`, exact: true }).click()
      await opened.getByRole('menuitem', { name: action, exact: true }).waitFor()
    }, cid === '105' ? 'middle-click-no-preview' : undefined)
  }

  await page.goto(`${origin}/#/drive/105`)
  await filename('未知格式.bin').click()
  await page.getByText('暂不支持打开该文件类型', { exact: true }).waitFor()
  await page.getByRole('button', { name: '知道了', exact: true }).click()

  await page.goto(`${origin}/#/drive/0`)
  await page.reload()
  const file = item('欢迎使用本地演示.txt')
  const folder = item('图片')
  const to = await point(folder.locator('[data-file-kind="folder"]').first())
  const from = await point(file.locator('[data-file-kind]').first())
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  try {
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await folder.and(page.locator('[data-dropzone="true"]')).waitFor()
  }
  finally {
    await page.mouse.up()
  }
  const move = page.getByRole('dialog', { name: '移到目标文件夹', exact: true })
  await move.getByText(/欢迎使用本地演示\.txt/).waitFor()
  await move.getByRole('button', { name: '取消', exact: true }).click()
  await move.waitFor({ state: 'hidden' })
  await file.getByText('欢迎使用本地演示.txt', { exact: true }).waitFor()

  process.stdout.write('卡片、列表、长廊及搜索真实坐标中键通过，含独立预览、无预览定位、独立控件、多选、左键、拖动和相邻条目。\n')
}
