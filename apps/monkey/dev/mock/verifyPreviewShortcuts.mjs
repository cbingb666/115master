import assert from 'node:assert/strict'
import process from 'node:process'

const bindings = {
  prevImage: ['j'],
  nextImage: ['k'],
  closeImage: ['q'],
  findSubtitle: ['g'],
  nextMatch: ['ArrowRight'],
  previousMatch: ['ArrowLeft'],
  nextCue: ['j'],
  previousCue: ['k'],
  closeSubtitle: ['q'],
  closeNfo: ['q'],
  closeVideo: ['q'],
}

export async function verifyPreviewShortcuts(page, origin, capture) {
  page.setDefaultTimeout(9000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(origin)
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  async function openSettings() {
    await page.getByRole('button', { name: '偏好设置', exact: true }).click()
    await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '快捷键', exact: true }).click()
    await settings.getByRole('radio', { name: '预览', exact: true }).check()
  }
  await openSettings()
  const previewRows = settings.locator('[data-shortcut-row^="preview:"]')
  assert.deepEqual((await previewRows.evaluateAll(rows => rows.map(row => row.dataset.shortcutRow.split(':')[1]))).sort(), Object.keys(bindings).sort())
  const pictureRow = settings.locator('[data-shortcut-row="preview:prevImage"]')
  const firstKey = pictureRow.getByRole('button').first()
  await firstKey.click()
  const editor = page.getByRole('dialog', { name: '修改快捷键' })
  const recorder = editor.getByRole('button', { name: '录入快捷键' })
  assert.equal(await editor.evaluate(el => el.parentElement === document.body), true)
  await recorder.press('ArrowRight')
  await editor.getByRole('alert').filter({ hasText: '下一张' }).waitFor()
  assert.equal(await editor.getByRole('button', { name: '保存' }).isDisabled(), true)
  await capture?.('preview-shortcuts-conflict')
  await recorder.press('Escape')
  await firstKey.and(page.locator(':focus')).waitFor()

  await settings.getByRole('button', { name: '导入', exact: true }).click()
  const importing = page.getByRole('dialog', { name: '导入预览快捷键' })
  const text = importing.getByRole('textbox', { name: '快捷键配置' })
  await text.fill(JSON.stringify({ scope: 'preview', actionKeyBindings: { prevImage: ['ArrowRight'] } }))
  await importing.getByRole('button', { name: '导入', exact: true }).click()
  await importing.getByRole('alert').filter({ hasText: '冲突' }).waitFor()
  await text.fill(JSON.stringify({ scope: 'preview', actionKeyBindings: bindings }))
  await importing.getByRole('button', { name: '导入', exact: true }).click()
  await firstKey.filter({ hasText: 'J' }).waitFor()
  await page.reload()
  await openSettings()
  await settings.getByRole('button', { name: '导出', exact: true }).click()
  const exporting = page.getByRole('dialog', { name: '导出预览快捷键' })
  assert.deepEqual(JSON.parse(await exporting.getByRole('textbox', { name: '快捷键配置' }).inputValue()), {
    scope: 'preview',
    actionKeyBindings: bindings,
  })
  await exporting.getByRole('button', { name: '关闭', exact: true }).click()
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  process.stdout.write('预览设置：11 项可编辑，录键与导入拦截同场景冲突，Esc 还焦，分区导入刷新后可原样导出。\n')

  await page.goto(`${origin}/#/drive/101`)
  await page.getByText('演示图片.svg', { exact: true }).click()
  const lightbox = page.locator('.ui-lightbox-dialog')
  await lightbox.getByRole('button', { name: 'Slide to #2', exact: true }).click()
  const picturePosition = lightbox.locator('[data-app-image-position]')
  await picturePosition.filter({ hasText: /^2\// }).waitFor()
  for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'ArrowRight', 'ArrowDown', 'PageDown', 'Escape', 'Backspace', 'Delete']) {
    await page.keyboard.press(key)
    assert.match(await picturePosition.textContent(), /^2\//, `${key} 不应切换或关闭图片`)
  }
  await page.keyboard.press('j')
  await picturePosition.filter({ hasText: /^1\// }).waitFor()
  await page.keyboard.press('k')
  await picturePosition.filter({ hasText: /^2\// }).waitFor()
  await page.keyboard.press('s')
  assert.equal(await page.getByRole('textbox', { name: '搜索文件' }).count(), 0)
  await page.keyboard.press('q')
  await lightbox.waitFor({ state: 'hidden' })
  process.stdout.write('图片：左、上、PgUp → J；右、下、PgDn → K；Esc、退格、Del → Q。旧键失效，网盘 S 未触发。\n')

  await page.goto(`${origin}/#/drive/103`)
  await page.getByText('潮汐来信.nfo', { exact: true }).click()
  const nfo = page.getByRole('complementary', { name: 'NFO 预览', exact: true })
  await nfo.getByText('潮汐来信', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await nfo.isVisible(), true)
  await page.keyboard.press('q')
  await nfo.waitFor({ state: 'hidden' })
  process.stdout.write('NFO：Esc → Q。\n')

  await page.goto(`${origin}/#/drive/100`)
  await page.getByText('本地演示.srt', { exact: true }).click()
  const subtitle = page.locator('[data-subtitle-preview]:visible')
  await subtitle.getByText('这是本地生成的演示视频。', { exact: true }).waitFor()
  const input = subtitle.getByRole('textbox', { name: '搜索台词', exact: true })
  for (const key of ['Control+f', 'Meta+f'])
    await page.keyboard.press(key)
  assert.equal(await input.count(), 0)
  await page.keyboard.press('g')
  await input.fill('本地')
  const status = subtitle.getByRole('status', { name: '搜索匹配数' })
  await status.filter({ hasText: '1 / 2' }).waitFor()
  for (const key of ['Enter', 'Shift+Enter']) {
    await input.press(key)
    assert.match(await status.textContent(), /1\s*\/\s*2/, `${key} 不应切换匹配`)
  }
  await input.press('ArrowRight')
  await status.filter({ hasText: '2 / 2' }).waitFor()
  await input.press('ArrowLeft')
  await status.filter({ hasText: '1 / 2' }).waitFor()
  await input.press('g')
  await input.press('q')
  assert.equal(await input.inputValue(), '本地gq')
  await subtitle.getByRole('button', { name: '搜索台词', exact: true }).focus()
  await page.keyboard.press('Escape')
  assert.equal(await input.isVisible(), true)
  await page.keyboard.press('q')
  await input.waitFor({ state: 'hidden' })
  await page.keyboard.press('q')
  await subtitle.waitFor({ state: 'hidden' })
  process.stdout.write('字幕：Ctrl/⌘+F → G，Enter / Shift+Enter → 右 / 左，Esc → Q 分层关闭。输入框里的 G 和 Q 仍为文本。\n')

  const video = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: '本地演示.mp4', exact: true }) })
  const quickPreview = video.locator('[data-video-quick-preview]')
  await video.getByRole('button', { name: '播放预览：本地演示.mp4' }).click()
  await quickPreview.and(page.locator(':not([data-video-quick-preview="idle"])')).waitFor()
  await page.keyboard.press('Escape')
  assert.notEqual(await quickPreview.getAttribute('data-video-quick-preview'), 'idle')
  await page.keyboard.press('q')
  await quickPreview.and(page.locator('[data-video-quick-preview="idle"]')).waitFor()
  process.stdout.write('视频快览：Esc → Q，旧键失效。\n')

  await page.goto(`${origin}/#/video/mock-video`)
  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '打开字幕列表', exact: true }).click()
  await page.getByRole('complementary', { name: '字幕', exact: true }).getByRole('button', { name: '查看 本地演示', exact: true }).click()
  await subtitle.getByText('这是本地生成的演示视频。', { exact: true }).waitFor()
  const cue = index => subtitle.locator(`li[data-index="${index}"] button`)
  await cue(0).focus()
  await page.keyboard.press('Tab')
  assert.equal(await cue(1).and(page.locator(':focus')).count(), 0)
  await cue(1).focus()
  await page.keyboard.press('Shift+Tab')
  assert.equal(await cue(0).and(page.locator(':focus')).count(), 0)
  await cue(0).focus()
  await page.keyboard.press('j')
  await cue(1).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('k')
  await cue(0).and(page.locator(':focus')).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await subtitle.isVisible(), true)
  await page.keyboard.press('q')
  await subtitle.waitFor({ state: 'hidden' })
  process.stdout.write('播放器字幕：Tab / Shift+Tab → J / K，旧键保留原生焦点导航。Q 关闭预览，未触发播放器快捷键。\n')

  await page.goto(origin)
  await openSettings()
  await firstKey.click()
  await editor.getByRole('button', { name: '移除按键' }).click()
  await pictureRow.getByRole('button', { name: '为上一张添加快捷键' }).and(page.locator(':focus')).waitFor()
  await settings.getByRole('textbox', { name: '搜索快捷键', exact: true }).fill('关闭 NFO')
  await settings.locator('[data-shortcut-row="preview:closeNfo"]').waitFor()
  await settings.getByRole('button', { name: '清空搜索' }).click()
  await settings.getByRole('button', { name: '重置预览', exact: true }).click()
  const reset = page.getByRole('dialog', { name: '重置预览快捷键' })
  await reset.getByRole('button', { name: '恢复默认' }).click()
  await firstKey.filter({ hasText: '←' }).waitFor()
  process.stdout.write('预览分区：清空单项、更新后还焦、搜索和分区重置通过。\n')
}
