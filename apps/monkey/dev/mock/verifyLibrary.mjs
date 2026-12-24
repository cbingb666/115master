import assert from 'node:assert/strict'
import process from 'node:process'

const HOME_READY_TIMEOUT = 30_000

async function waitForToast(page, text) {
  await page.locator('.ui-toast__title-text').filter({ hasText: text }).first().waitFor({ timeout: 5_000 })
}

function libraryNav(page) {
  return page.getByRole('navigation', { name: '文件导航', exact: true })
}

async function activeNavText(page) {
  return await page.evaluate(() => {
    const links = [...document.querySelectorAll('nav[aria-label="文件导航"] a[aria-current="page"]')]
    const visible = links.find(element => element.getClientRects().length > 0) ?? links[0]
    const badge = visible?.querySelector('[data-app-menu-library-badge]')?.textContent ?? ''
    const text = (visible?.textContent ?? '').replace(/\s+/g, ' ')
    return (badge ? text.replace(badge, '') : text).trim()
  })
}

async function libraryBadgeText(page) {
  return await page.evaluate(() => {
    const badge = [...document.querySelectorAll('[data-app-menu-library-badge]')]
      .find(element => element.getClientRects().length > 0)
    return (badge?.textContent ?? '').trim()
  })
}

async function videoState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-app-library-cinema]')
    const video = root?.querySelector('video')
    return {
      state: root?.querySelector('[data-cinema-state]')?.getAttribute('data-cinema-state'),
      paused: video?.paused ?? true,
      currentTime: video?.currentTime ?? 0,
      readyState: video?.readyState ?? 0,
    }
  })
}

async function waitForCinema(page, title) {
  const cinema = page.locator('[data-app-library-cinema]')
  await cinema.waitFor({ timeout: 15_000 })
  await cinema.locator('.lib-cinema__title strong').filter({ hasText: title }).waitFor()
  await page.waitForFunction(() => {
    const video = document.querySelector('[data-app-library-cinema] video')
    return video && video.readyState >= 2
  }, undefined, { timeout: 15_000 })
  return cinema
}

async function verifyOnboardingAndScan(page, origin, capture) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}/?mlDelay=600#/library`)
  const onboarding = page.locator('[data-app-library-onboarding]')
  await onboarding.waitFor()
  await onboarding.getByRole('heading', { name: '把网盘里的视频，整理成一座影库' }).waitFor()
  assert.equal(await onboarding.locator('.lib-onb-mini').count(), 3, '开场海报应展示三张片卡')
  assert.equal(await onboarding.locator('[data-app-lib-onb-points] li').count(), 3, '应展示三条说明')
  for (const text of ['不改动网盘', '来源可调', '随时可停'])
    assert.match(await onboarding.locator('[data-app-lib-onb-points]').textContent() ?? '', new RegExp(text), `说明应包含 ${text}`)
  assert.equal(await onboarding.locator('[data-onb-src-cat]').count(), 4, '应展示四条分类来源链')
  assert.match(await onboarding.locator('[data-onb-src-cat="movie"]').textContent() ?? '', /豆瓣.*Cinemeta.*IMDb.*Bangumi.*JustWatch/)
  assert.match(await onboarding.locator('[data-onb-src-cat="jav_code"]').textContent() ?? '', /JavDB.*JavBus/)
  assert.equal(await activeNavText(page), '影库', '侧栏影库 tab 应处于选中状态')

  const navLinks = await libraryNav(page).getByRole('link').allTextContents()
  assert.deepEqual(navLinks.map(text => text.replace(/\s+/g, ' ').trim()), ['全部文件', '影库', '收藏', '最近播放', '回收站'], '影库 tab 应位于全部文件之后')
  assert.equal(await page.locator('[data-app-library-toolbar] #libSearchInput').count(), 0, '未开启影库时不显示搜索框')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0, '未开启影库时不显示 hero')
  await capture?.('library-onboarding')

  await onboarding.locator('[data-app-lib-onb-scope-choice] input[value="folders"]').click()
  const enableBtn = onboarding.locator('[data-action="onb-enable"]')
  assert.equal(await enableBtn.isDisabled(), true, '仅选定目录且未勾选时不能开启')
  assert.match(await onboarding.locator('[data-app-lib-onb-selected]').textContent() ?? '', /至少选择一个目录/)
  await onboarding.locator('[data-ml-folder-checkbox="100"]').waitFor()
  await onboarding.locator('[data-ml-folder-checkbox="100"]').click()
  assert.equal(await onboarding.locator('[data-app-lib-onb-selected]').textContent(), '已选 1 个目录')
  assert.match(await onboarding.locator('[data-ml-folder-chip="100"]').textContent() ?? '', /视频与字幕/)
  assert.equal(await enableBtn.isDisabled(), false, '勾选目录后可以开启')
  await capture?.('library-onboarding-scope')
  await enableBtn.click()
  const scanBadgePromise = page.waitForFunction(() => {
    const badge = [...document.querySelectorAll('[data-app-menu-library-badge]')]
      .find(element => element.getClientRects().length > 0)
    return /^(?:\d+%|扫描中)$/.test((badge?.textContent ?? '').trim())
  }, undefined, { timeout: 2_000 })

  const panel = page.locator('[data-media-library-panel]')
  await panel.waitFor()
  await panel.getByRole('heading', { name: '扫描与匹配', exact: true }).waitFor()
  await panel.locator('[data-ml-view="building"]').waitFor()
  await scanBadgePromise
  await panel.locator('[data-ml-pause-btn]').waitFor({ timeout: 15_000 })
  assert.match(await panel.locator('[data-ml-progress-count]').textContent() ?? '', /已处理 \d+ \/ 11 个视频/)
  await capture?.('library-scanning-panel')

  await panel.locator('[data-ml-pause-btn]').click()
  await panel.locator('[data-ml-view="paused"]').waitFor()
  await panel.getByRole('heading', { name: '后台已暂停', exact: true }).waitFor()
  await panel.locator('[data-ml-resume-btn]').waitFor()
  await capture?.('library-paused-panel')
  await panel.locator('[data-ml-resume-btn]').click()
  await panel.locator('[data-ml-view="building"]').waitFor()
  await panel.locator('[data-ml-pause-btn]').waitFor({ timeout: 10_000 })

  await panel.locator('[data-ml-close-btn]').click()
  await panel.waitFor({ state: 'hidden' })
  const scanBanner = page.locator('[data-app-lib-scan-banner]')
  await scanBanner.waitFor()
  assert.match(await scanBanner.textContent() ?? '', /正在匹配海报与简介/, '扫描中应显示匹配进度横幅')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0, '扫描中应隐藏 hero')
  const scanLabel = (await page.locator('[data-app-library-toolbar] [data-action="open-panel"]').textContent() ?? '').trim()
  assert.match(scanLabel, /^匹配中(?: \d+%)?$/, `工具栏应显示扫描百分比，实际：${scanLabel}`)
  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length > 0, undefined, { timeout: 15_000 })
  assert.equal(await scanBanner.count(), 1, '关闭面板后扫描继续，横幅保留')
  await capture?.('library-scanning')

  await scanBanner.getByRole('button', { name: '查看进度', exact: true }).click()
  await panel.waitFor()
  await panel.locator('[data-ml-view="building"]').waitFor()
  await scanBanner.waitFor({ state: 'detached', timeout: HOME_READY_TIMEOUT })
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  const syncNow = panel.locator('[data-ml-sync-now-btn]')
  const done = panel.locator('[data-ml-done-btn]')
  await syncNow.waitFor()
  await done.waitFor()
  await capture?.('library-scan-complete-panel')

  await syncNow.click()
  await waitForToast(page, '已开始同步，正在检查新增视频')
  await syncNow.waitFor({ timeout: HOME_READY_TIMEOUT })
  await done.click()
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await page.locator('[data-app-lib-pending-banner]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 7, undefined, { timeout: HOME_READY_TIMEOUT })
  assert.equal(await page.locator('[data-app-lib-pending-banner]').textContent().then(text => text?.includes('2 个视频还没匹配')), true, '待匹配横幅应提示 2 个视频')
  assert.equal(await libraryBadgeText(page), '2', '侧栏待匹配数量应为 2')
  assert.match(await page.locator('[data-app-library-toolbar] [data-action="open-panel"]').textContent() ?? '', /扫描与匹配/)
}

async function verifyHomeContent(page, origin, capture) {
  const hero = page.locator('[data-app-lib-hero]')
  await hero.getByRole('heading', { name: '星际远航', exact: true }).waitFor()
  assert.equal(await hero.getAttribute('data-hero-film'), 'douban:mock_interstellar', 'hero 默认取评分最高影片')
  const picks = hero.locator('[data-action="hero-pick"]')
  assert.deepEqual(await picks.allTextContents().then(list => list.map(text => text.trim())), ['星际远航', '环星纪', '潮汐来信'], 'hero 应取评分 top3 作为切换缩略图')
  assert.equal(await picks.first().getAttribute('aria-pressed'), 'true')
  const heroText = await hero.textContent() ?? ''
  for (const text of ['2026', '9.1', 'Voyage Beyond', '科幻', '冒险', '深空勘测队'])
    assert.ok(heroText.includes(text), `hero 应显示 ${text}`)
  assert.equal(await hero.getByRole('button', { name: '立即播放', exact: true }).count(), 1)
  assert.equal(await hero.getByRole('button', { name: /查看详情/ }).count(), 1)
  assert.match(await hero.locator('.lib-hero__bg').evaluate(el => getComputedStyle(el).backgroundImage), /\/mock-assets\/films\//, 'hero 应有全幅背景图')
  assert.ok(await hero.evaluate(el => el.getBoundingClientRect().height >= 360), '首屏 hero 应有足够高度')

  const rails = page.locator('[data-rail-sec]')
  assert.equal(await rails.count(), 3, '首页应展示继续观看、最近加入、高分推荐三条轨道')
  assert.deepEqual(await rails.locator('.lib-sec-head h2').allTextContents(), ['继续观看', '最近加入', '高分推荐'])
  const continueCard = page.locator('#rail-cw [data-action="continue-watch"]').first()
  await continueCard.waitFor()
  assert.match(await continueCard.getAttribute('aria-label') ?? '', /继续播放：潮汐来信/)
  assert.match(await page.locator('#rail-cw .lib-cwcard__meta').first().textContent() ?? '', /已看 3%/)
  assert.equal(await page.locator('#rail-top .lib-pcard').count(), 6, '高分推荐轨道应包含 8 分以上 6 部影片')
  await page.waitForFunction(() => [...document.querySelectorAll('.lib-pcard img, .lib-cwcard img')]
    .filter(img => img.getBoundingClientRect().top < innerHeight)
    .every(img => img.complete && img.naturalWidth > 0), undefined, { timeout: 10_000 })

  for (const [action, count] of [['lib-cat', 3], ['lib-genre', 7], ['lib-tag', 3]]) {
    const chips = page.locator(`[data-action="${action}"]`)
    assert.ok(await chips.count() >= count, `${action} 筛选组应包含全部选项`)
    assert.equal(await chips.first().getAttribute('aria-pressed'), 'true', `${action} 全部选项默认选中`)
  }
  await page.waitForFunction(() => {
    const tags = [...document.querySelectorAll('[data-action="lib-tag"]')]
      .map(element => (element.textContent ?? '').replace(/\s+/g, ''))
    return tags.includes('演示素材5') && tags.includes('待整理2')
  }, undefined, { timeout: 10_000 })
  const folderCards = page.locator('[data-action="open-folder"]')
  assert.ok(await folderCards.count() >= 2, '底部应展示按网盘目录聚合的卡片')
  assert.match(await folderCards.first().textContent() ?? '', /部影片/, '目录卡片应展示影片与视频数量')
  await capture?.('library-home')

  await picks.nth(1).click()
  await hero.getByRole('heading', { name: '环星纪', exact: true }).waitFor()
  assert.equal(await hero.getAttribute('data-hero-film'), 'douban:mock_orbital_chronicle', '点击缩略图应切换 hero')
  assert.equal(await picks.nth(1).getAttribute('aria-pressed'), 'true')
  assert.match(await hero.textContent() ?? '', /8\.9/)
  await picks.first().click()
  await hero.getByRole('heading', { name: '星际远航', exact: true }).waitFor()

  const search = page.locator('#libSearchInput')
  await search.fill('潮汐')
  await page.locator('.lib-results').waitFor()
  assert.equal(await hero.count(), 0, '搜索时隐藏 hero')
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /筛选结果/)
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /1 部/)
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /搜索「潮汐」/)
  assert.deepEqual(await page.locator('.lib-poster-grid .lib-pcard__title').allTextContents(), ['潮汐来信'])
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await hero.waitFor()
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 7)

  await search.fill('沈芦')
  await page.locator('.lib-results').waitFor()
  assert.ok(await page.locator('.lib-poster-grid .lib-pcard').count() >= 2, '搜索应匹配演职员')
  await search.fill('')
  await hero.waitFor()

  await page.locator('[data-action="lib-genre"][data-val="科幻"]').click()
  await page.locator('.lib-results').waitFor()
  assert.equal(await hero.count(), 0, '筛选时隐藏 hero')
  assert.equal(await page.locator('.lib-poster-grid .lib-pcard').count(), 3, '科幻类型应有 3 部影片')
  await page.locator('[data-action="lib-tag"][data-val="2"]').click()
  assert.equal(await page.locator('.lib-poster-grid .lib-pcard').count(), 1, '叠加待整理标签后应只剩 1 部')
  assert.deepEqual(await page.locator('.lib-poster-grid .lib-pcard__title').allTextContents(), ['液态频谱'])
  await page.locator('.lib-result-head [data-action="clear-filters"]').click()
  await hero.waitFor()
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 7)

  const sortButton = page.locator('[data-action="cycle-sort"]')
  assert.match(await sortButton.textContent() ?? '', /最近加入/)
  await sortButton.click()
  await page.waitForFunction(() => document.querySelector('[data-action="cycle-sort"]')?.textContent?.includes('评分最高'))
  assert.equal(await page.locator('#rail-all .lib-pcard__title').first().textContent(), '星际远航', '评分排序首位应为 9.1 的星际远航')
  assert.equal(await page.locator('[data-rail-sec]').count(), 2, '评分排序时隐藏高分推荐轨道')
  assert.match(await page.locator('[data-rail-sec="all"] .lib-sec-head').textContent() ?? '', /全部影片/)
  await sortButton.click()
  await page.waitForFunction(() => document.querySelector('[data-action="cycle-sort"]')?.textContent?.includes('年份最新'))
  assert.equal(await page.locator('[data-rail-sec]').count(), 3)
  await sortButton.click()
  await page.waitForFunction(() => document.querySelector('[data-action="cycle-sort"]')?.textContent?.includes('标题'))
  assert.equal(await page.locator('#rail-all .lib-pcard__title').first().textContent(), '本地演示', '标题排序首位应为本地演示')
  await sortButton.click()
  await page.waitForFunction(() => document.querySelector('[data-action="cycle-sort"]')?.textContent?.includes('最近加入'))
  assert.equal(await page.locator('[data-rail-sec]').count(), 3)

  const track = page.locator('#rail-all')
  const beforeScroll = await track.evaluate(el => el.scrollLeft)
  await page.locator('[data-action="rail-scroll"][data-rail="all"][data-dir="1"]').click()
  await page.waitForFunction(previous => (document.querySelector('#rail-all')?.scrollLeft ?? 0) > previous + 40, beforeScroll, { timeout: 5_000 })
  await page.locator('[data-action="rail-scroll"][data-rail="all"][data-dir="-1"]').click()
  await page.waitForFunction(previous => (document.querySelector('#rail-all')?.scrollLeft ?? 0) < previous, beforeScroll + 1, { timeout: 5_000 })
  process.stdout.write('首页 hero 切换、搜索、筛选、排序与轨道滚动通过。\n')

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  assert.equal(await page.locator('html').getAttribute('data-app-immersive'), '1')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false, '沉浸模式应收起侧栏')
  assert.equal(await page.locator('[data-app-task-entry]').isVisible(), false, '沉浸模式应隐藏右下角任务浮钮')
  assert.equal(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).position), 'absolute', '沉浸模式工具栏悬浮在内容上')
  assert.equal(await page.locator('[data-action="toggle-immersive"]').getAttribute('aria-pressed'), 'true')
  assert.match(await page.locator('[data-action="toggle-immersive"]').textContent() ?? '', /退出沉浸/)
  const immersiveHero = await page.locator('[data-app-lib-hero]').evaluate(el => el.getBoundingClientRect())
  assert.ok(immersiveHero.height >= 500 && Math.round(immersiveHero.x) === 0, `沉浸 hero 应全幅铺开，实际 ${JSON.stringify(immersiveHero)}`)
  assert.ok(await page.locator('.lib-page').evaluate((el) => {
    const background = getComputedStyle(el).backgroundColor
    return background === 'rgb(16, 19, 28)' || background === 'rgb(11, 13, 20)'
  }), '沉浸模式应使用深蓝黑夜间氛围')
  assert.ok(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).color === 'rgb(255, 255, 255)'))
  await capture?.('library-immersive-home')

  await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.waitFor()
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.app-library-immersive').count().then(count => count > 0), true, '关闭偏好设置后应仍处于沉浸模式')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 1, '关闭偏好设置后仍回到沉浸首页')

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  assert.equal(await page.locator('html').getAttribute('data-app-immersive'), null)
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true, '退出沉浸模式后恢复侧栏')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 1)
  process.stdout.write('沉浸模式切换、偏好设置往返与浅色 Space 恢复通过。\n')
}

async function verifyCinemaKeyboard(page, origin, capture) {
  const continuePlay = page.locator('#rail-cw [data-action="continue-watch"]').first()
  await continuePlay.click()
  const cinema = await waitForCinema(page, '潮汐来信')
  assert.match(await cinema.locator('.lib-cinema__title').textContent() ?? '', /潮汐来信\.mp4/, '影厅应显示当前文件名')
  assert.equal(await cinema.locator('[data-action="cinema-version"]').count(), 0, '单版本影片不显示多版本切换')
  assert.match(await cinema.locator('[data-app-cinema-time]').textContent() ?? '', /00:0[12]\s*\/\s*00:03/, '继续观看应从上次进度附近开始并显示总时长')
  await page.waitForFunction(() => {
    const video = document.querySelector('[data-app-library-cinema] video')
    return video && !video.paused && video.currentTime > 1.15
  }, undefined, { timeout: 10_000 })
  const initial = await videoState(page)
  assert.equal(initial.state, 'playing')
  assert.ok(initial.currentTime > 1.1, `播放进度应自动推进，实际 ${initial.currentTime}`)
  await capture?.('library-cinema')

  await page.keyboard.press('Space')
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-app-library-cinema]')
    const video = root?.querySelector('video')
    return root?.querySelector('[data-cinema-state]')?.getAttribute('data-cinema-state') === 'paused' && video?.paused === true
  }, undefined, { timeout: 5_000 })
  const pausedAt = (await videoState(page)).currentTime
  await page.waitForTimeout(500)
  assert.ok(Math.abs((await videoState(page)).currentTime - pausedAt) < 0.05, 'Space 暂停后进度应停住')
  assert.equal(await cinema.locator('[data-action="cinema-toggle"]').getAttribute('aria-label'), '播放')

  await page.keyboard.press('Space')
  await page.waitForFunction((paused) => {
    const video = document.querySelector('[data-app-library-cinema] video')
    return video && !video.paused && video.currentTime > paused + 0.15
  }, pausedAt, { timeout: 5_000 })
  assert.equal(await cinema.locator('[data-cinema-state]').getAttribute('data-cinema-state'), 'playing')
  await cinema.locator('[data-action="cinema-toggle"]').click()
  await page.waitForFunction(() => document.querySelector('[data-app-library-cinema] video')?.paused === true, undefined, { timeout: 5_000 })
  await cinema.locator('[data-action="cinema-toggle"]').click()
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-app-library-cinema]')
    const video = root?.querySelector('video')
    return video && !video.paused && root?.querySelector('[data-cinema-state]')?.getAttribute('data-cinema-state') === 'playing'
  }, undefined, { timeout: 5_000 })
  await cinema.locator('[data-action="cinema-back"]').click()
  await cinema.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 1)

  await page.locator('[data-action="hero-play"]').click()
  const heroCinema = await waitForCinema(page, '星际远航')
  assert.match(await heroCinema.locator('.lib-cinema__title').textContent() ?? '', /星际远航\.mkv/)
  assert.equal(await heroCinema.locator('[data-action="cinema-version"]').count(), 0)
  await page.keyboard.press('Escape')
  await heroCinema.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 1, 'Esc 退出影厅后返回影库首页')
  process.stdout.write('继续观看进影厅、自动进度、Space/按钮暂停继续与 Esc/返回退出通过。\n')
}

async function verifyImmersiveDetailAndLocate(page, origin, capture) {
  await page.locator('#rail-all [data-action="open-film"][data-film="douban:mock_multi_format"]').click()
  const detail = page.locator('[data-app-library-detail][data-film="douban:mock_multi_format"]')
  await detail.waitFor()
  await page.waitForURL(/#\/library\/film\/douban:mock_multi_format$/)
  assert.equal(await activeNavText(page), '影库', '影片详情仍应高亮影库 tab')
  await detail.getByRole('heading', { name: '多格式演示', exact: true }).waitFor()
  assert.equal(await detail.locator('.lib-dt-poster img').evaluate(img => img.complete && img.naturalWidth > 0), true, '详情海报应正常加载')
  assert.ok(await detail.locator('.lib-dt-hero').evaluate(el => el.getBoundingClientRect().height >= 300), '详情应使用全幅背景墙')
  const detailText = await detail.textContent() ?? ''
  for (const text of ['2024', '8.5', '剧情', '实验', '同一部影片', '多格式样例', '演示素材', '待整理'])
    assert.ok(detailText.includes(text), `详情应显示 ${text}`)
  const versions = detail.locator('.lib-file-row')
  assert.equal(await versions.count(), 3, '多格式演示应聚合 3 个版本')
  assert.equal(await detail.locator('[data-default-version]').count(), 1, '默认版本只标记一个')
  assert.match(await detail.locator('.lib-file-row').filter({ has: page.locator('[data-default-version]') }).textContent() ?? '', /webm/i, '最大尺寸的 WEBM 为默认版本')
  for (const version of await versions.all()) {
    assert.equal(await version.locator('[data-action="play-file"]').count(), 1)
    assert.equal(await version.locator('[data-action="locate"]').count(), 1)
    assert.equal(await version.locator('[data-action="manage-file"]').count(), 1)
    assert.equal(await version.locator('[data-action="open-in-drive"]').count(), 1)
  }
  assert.ok(await detail.locator('[data-rail-sec="related"] .lib-pcard').count() >= 1, '详情底部应显示相关影片轨道')
  assert.ok(!(await detail.locator('[data-rail-sec="related"] .lib-pcard__title').allTextContents()).includes('多格式演示'), '相关影片不应包含当前影片')

  await versions.first().locator('[data-action="manage-file"]').click()
  await page.getByRole('menuitem').first().waitFor()
  const menuLabels = await page.getByRole('menuitem').allTextContents()
  for (const label of ['播放此版本', '定位到网盘', '在网盘打开', '文件信息', '重命名', '打标签', '收藏', '移动到', '删除'])
    assert.ok(menuLabels.some(text => text.includes(label)), `管理菜单应包含 ${label}`)
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'hidden' })
  await capture?.('library-detail')

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false)
  await capture?.('library-detail-immersive')

  await detail.locator('[data-action="detail-play"]').click()
  const cinema = await waitForCinema(page, '多格式演示')
  const pills = cinema.locator('[data-action="cinema-version"]')
  assert.equal(await pills.count(), 3, '影厅应显示 3 个版本切换 pill')
  assert.deepEqual(await pills.allTextContents().then(list => list.map(text => text.trim())), ['WEBM', 'MOV', 'MKV'])
  assert.equal((await pills.nth(0).getAttribute('aria-pressed')), 'true', '默认激活 WEBM')
  assert.match(await cinema.locator('.lib-cinema__title').textContent() ?? '', /多格式演示\.webm/)
  await capture?.('library-cinema-multi')

  const clickVersion = async (label) => {
    const pill = pills.filter({ hasText: label })
    await pill.click()
    await page.waitForFunction((expected) => {
      const root = document.querySelector('[data-app-library-cinema]')
      return root?.querySelector('.lib-cinema__title span')?.textContent === expected
        && root?.querySelector('[data-action="cinema-version"][aria-pressed="true"]')?.textContent?.trim() === expected.split('.').pop().toUpperCase()
    }, `多格式演示.${label.toLowerCase()}`, { timeout: 10_000 })
    await page.waitForFunction(() => {
      const root = document.querySelector('[data-app-library-cinema]')
      const video = root?.querySelector('video')
      return video && video.readyState >= 2 && !root?.querySelector('[role="alert"]')
    }, undefined, { timeout: 15_000 })
  }
  await clickVersion('MKV')
  await clickVersion('MOV')
  assert.match(await cinema.locator('.lib-cinema__title').textContent() ?? '', /多格式演示\.mov/)

  await cinema.locator('[data-action="cinema-locate"]').click()
  await cinema.waitFor({ state: 'detached' })
  await page.waitForURL(/#\/drive\/103\?/)
  assert.match(page.url(), /locate=211/, '定位应带上当前 MOV 版本的文件 id')
  assert.match(page.url(), /from=library/, '定位链接应标记来自影库')
  assert.match(page.url(), /return=\/library\/film\/douban:mock_multi_format/)
  assert.equal(await activeNavText(page), '全部文件', '定位到网盘后应切回全部文件高亮')
  assert.equal(await page.locator('.app-library-immersive').count().then(count => count > 0), false, '进入网盘后不应保留沉浸壳层')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true)
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.equal(await page.locator('[data-app-drive-active="true"] [data-located]').count(), 1)
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /多格式演示\.mov/)
  const returnBar = page.locator('[data-app-drive-active="true"] [data-app-drive-library-return]')
  assert.match(await returnBar.textContent() ?? '', /已从影库定位：多格式演示\.mov/)
  await capture?.('library-drive-located')

  await returnBar.locator('[data-action="back-to-library"]').click()
  await detail.waitFor()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')), undefined, { timeout: 5_000 })
  assert.equal(await activeNavText(page), '影库')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false, '返回后应恢复沉浸详情')
  assert.equal(await detail.getByRole('heading', { name: '多格式演示', exact: true }).count(), 1)

  await detail.locator('.lib-dt-actions [data-action="locate"]').click()
  await detail.waitFor({ state: 'hidden' })
  await page.waitForURL(/#\/drive\/103\?/)
  assert.match(page.url(), /locate=212/, '详情定位默认版本 WEBM 文件 id 212')
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /多格式演示\.webm/)
  assert.match(await page.locator('[data-app-drive-active="true"] [data-app-drive-library-return]').textContent() ?? '', /已从影库定位：多格式演示\.webm/)
  assert.equal(await page.locator('[data-app-drive-active="true"] [data-action="back-to-library"]').count(), 1)

  await page.locator('[data-app-drive-active="true"] [data-action="back-to-library"]').click()
  await detail.waitFor()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')), undefined, { timeout: 5_000 })

  await page.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await page.locator('.app-library-immersive').count().then(count => count > 0), true, '沉浸详情返回应落到沉浸首页')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false)

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true)
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  process.stdout.write('影片详情、多版本切换、影厅定位到网盘及沉浸详情往返恢复通过。\n')
}

async function verifySingleDetail(page, capture) {
  await page.locator('[data-action="hero-detail"]').click()
  await page.waitForURL(/#\/library\/film\/douban:mock_interstellar$/)
  const detail = page.locator('[data-app-library-detail][data-film="douban:mock_interstellar"]')
  await detail.waitFor()
  await detail.getByRole('heading', { name: '星际远航', exact: true }).waitFor()
  const text = await detail.textContent() ?? ''
  for (const textPart of ['2026', '9.1', 'Voyage Beyond', '科幻', '冒险', '深空勘测队', '演示素材', '示例影片'])
    assert.ok(text.includes(textPart), `详情应显示 ${textPart}`)
  assert.equal(await detail.locator('.lib-file-row').count(), 1)
  assert.equal(await detail.locator('[data-default-version]').count(), 0, '单版本不额外标记默认')
  assert.equal(await detail.locator('[data-action="detail-play"]').textContent().then(t => t?.includes('进入影厅')), true)
  assert.equal(await detail.locator('[data-action="detail-play"]').count(), 1)
  assert.equal(await detail.locator('.lib-dt-actions [data-action="locate"]').count(), 1)
  await capture?.('library-detail-single')

  await page.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
}

async function verifyThemeAndRecords(page, origin, capture) {
  await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.waitFor()
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '显示与浏览', exact: true }).click()
  const themeSelect = settings.getByRole('combobox', { name: '主题', exact: true })
  await themeSelect.selectOption('dark')
  await page.waitForFunction(() => document.getElementById('my-app')?.getAttribute('data-theme') === 'dark')
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.app-library-immersive').count().then(count => count > 0), false)
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true, '深色主题不应收起侧栏')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 1)
  const darkTokens = await page.locator('[data-app-lib-hero]').evaluate(el => getComputedStyle(el.closest('.lib-page')).backgroundColor)
  await capture?.('library-home-dark')

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  assert.equal(await page.locator('#my-app').getAttribute('data-theme'), 'dark')
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  assert.ok(darkTokens !== 'rgb(255, 255, 255)', `深色主题应使用深色卡片底色，实际 ${darkTokens}`)
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true)

  await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
  await settings.waitFor()
  await settings.getByRole('navigation', { name: '偏好设置分类' }).getByRole('button', { name: '显示与浏览', exact: true }).click()
  await themeSelect.selectOption('light')
  await page.waitForFunction(() => document.getElementById('my-app')?.getAttribute('data-theme') === 'light')
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })

  await page.locator('[data-app-lib-pending-banner]').getByRole('button', { name: '查看匹配记录', exact: true }).click()
  const panel = page.locator('[data-media-library-panel]')
  await panel.waitFor()
  await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  await panel.locator('[data-ml-audit-count="matched"]').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 11, undefined, { timeout: 15_000 })
  assert.equal((await panel.locator('[data-ml-audit-count="matched"]').textContent() ?? '').trim(), '9')
  assert.equal((await panel.locator('[data-ml-audit-count="unmatched"]').textContent() ?? '').trim(), '1')
  assert.equal((await panel.locator('[data-ml-audit-count="failed"]').textContent() ?? '').trim(), '1')
  await capture?.('library-match-records')

  const auditSearch = panel.locator('[data-ml-audit-search]')
  await auditSearch.fill('潮汐')
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 1, undefined, { timeout: 5_000 })
  assert.match(await panel.locator('[data-ml-audit-row]').textContent() ?? '', /潮汐来信/)
  await panel.locator('[data-ml-audit-search-clear]').click()
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 11, undefined, { timeout: 5_000 })

  await panel.locator('[data-ml-audit-tabs] input[value="failed"]').click()
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 1, undefined, { timeout: 5_000 })
  const failedRow = panel.locator('[data-ml-audit-row]').first()
  assert.match(await failedRow.textContent() ?? '', /雪夜列车/)
  await panel.locator('[data-ml-retry-failed]').waitFor()
  await panel.locator('[data-ml-retry-row]').click()
  await waitForToast(page, '已重新加入匹配队列')
  await page.waitForFunction(() => {
    const matched = document.querySelector('[data-ml-audit-count="matched"]')?.textContent?.trim()
    const failed = document.querySelector('[data-ml-audit-count="failed"]')?.textContent?.trim()
    return matched === '10' && failed === '0'
  }, undefined, { timeout: 15_000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 0, undefined, { timeout: 10_000 })
  assert.match(await panel.locator('[data-ml-audit-empty]').textContent() ?? '', /暂无失败记录/)

  await panel.locator('[data-ml-audit-tabs] input[value="matched"]').click()
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length > 0, undefined, { timeout: 10_000 })
  await auditSearch.fill('潮汐')
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 1, undefined, { timeout: 5_000 })
  const matchedRow = panel.locator('[data-ml-audit-row]').first()
  assert.equal(await matchedRow.getAttribute('data-ml-audit-action'), 'detail')
  await matchedRow.click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => decodeURIComponent(location.hash).startsWith('#/library/film/'), undefined, { timeout: 10_000 })
  const tideDetail = page.locator('[data-app-library-detail]')
  await tideDetail.waitFor()
  await tideDetail.getByRole('heading', { name: '潮汐来信', exact: true }).waitFor()
  await capture?.('library-detail-from-records')
  await tideDetail.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 8, undefined, { timeout: 10_000 })
  assert.match(await page.locator('[data-app-lib-pending-banner]').textContent() ?? '', /1 个视频还没匹配/)
  assert.equal(await libraryBadgeText(page), '1', '失败重试成功后侧栏只应剩 1 项未匹配')

  await page.locator('[data-app-library-toolbar] [data-action="open-panel"]').click()
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await panel.getByRole('heading', { name: '影库已就绪', exact: true }).waitFor()
  await panel.locator('[data-ml-sync-now-btn]').waitFor()
  await panel.locator('[data-ml-done-btn]').waitFor()
  await capture?.('library-ready-panel')
  await panel.locator('[data-ml-done-btn]').click()
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-app-lib-pending-banner]').getByRole('button', { name: '查看匹配记录', exact: true }).click()
  await panel.waitFor()
  await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  await panel.locator('[data-ml-audit-tabs] input[value="unmatched"]').click()
  const unmatchedRow = panel.locator('[data-ml-audit-row="264"]')
  await unmatchedRow.waitFor()
  assert.match(await unmatchedRow.textContent() ?? '', /家庭录像 2024/)
  assert.equal(await unmatchedRow.getAttribute('data-ml-audit-action'), 'locate')
  await unmatchedRow.click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForURL(/#\/drive\/107\?/)
  assert.match(page.url(), /locate=264/, '未匹配记录应定位到原文件')
  assert.match(page.url(), /from=library/, '匹配记录定位应标记来自影库')
  assert.match(page.url(), /return=(?:\/|%2F)library/, '匹配记录定位应可返回影库')
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /家庭录像 2024\.mp4/)
  const returnBar = page.locator('[data-app-drive-active="true"] [data-app-drive-library-return]')
  assert.match(await returnBar.textContent() ?? '', /已从影库定位：家庭录像 2024\.mp4/)
  await capture?.('library-unmatched-located')
  await returnBar.locator('[data-action="back-to-library"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await activeNavText(page), '影库')

  await page.locator('[data-action="open-folder"]').first().click()
  await page.waitForURL(/#\/drive\//)
  assert.equal(await activeNavText(page), '全部文件')
  await libraryNav(page).getByRole('link', { name: /^影库/ }).click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()

  const viewport = page.viewportSize()
  assert.ok(viewport)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, '窄屏不应横向溢出')
  assert.equal(await page.locator('[data-app-lib-hero]').isVisible(), true)
  const mobileHero = await page.locator('[data-app-lib-hero] h1').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })
  assert.ok(mobileHero.width > 120 && mobileHero.height < 90, `窄屏 hero 标题应正常横排，实际 ${JSON.stringify(mobileHero)}`)
  assert.equal(await page.locator('[data-action="hero-pick"]').count(), 3)
  await capture?.('library-mobile-home')
  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '导航菜单', exact: true })
  await drawer.waitFor()
  assert.ok(await drawer.getByRole('link', { name: /^影库/ }).count() >= 1, '窄屏导航菜单应保留影库入口')
  await capture?.('library-mobile-menu')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await page.setViewportSize(viewport)
  process.stdout.write('深色主题、匹配记录搜索筛选、失败重试、已匹配详情、未匹配定位与窄屏布局通过。\n')
}

async function waitForLibraryScanToSettle(page) {
  await page.waitForTimeout(250)
  await page.waitForFunction(
    () => Boolean(document.querySelector('[data-app-lib-hero]')) && !document.querySelector('[data-app-lib-scan-banner]'),
    undefined,
    { timeout: HOME_READY_TIMEOUT },
  )
}

async function verifyPreferencesAndLifecycle(page, capture) {
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  const nav = settings.getByRole('navigation', { name: '偏好设置分类' })
  const openLibraryPreferences = async () => {
    await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
    await settings.waitFor()
    await settings.locator('[data-pref-library]').waitFor()
  }
  const openScopeSubpage = async () => {
    await settings.locator('[data-pref-library] [data-action="pref-scope-open"]').click()
    const scopePage = settings.locator('[data-pref-library-scope]')
    await scopePage.waitFor()
    await scopePage.locator('[data-pref-scope-title]').getByText('扫描范围', { exact: true }).waitFor()
    return scopePage
  }
  const selectMovieFolder = async (scopePage) => {
    await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').click()
    const checkbox = scopePage.locator('[data-ml-folder-checkbox="100"]')
    await checkbox.waitFor()
    await checkbox.click()
    assert.equal(await scopePage.locator('[data-ml-selected-count]').textContent(), '已选 1 个目录')
  }

  await openLibraryPreferences()
  const libraryNavButton = nav.getByRole('button', { name: '影库', exact: true })
  assert.equal(await libraryNavButton.getAttribute('aria-current'), 'page', '从影库打开偏好应直接进入影库分类')
  const prefsRoot = settings.locator('[data-pref-library]')
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录')
  assert.equal(await prefsRoot.locator('[data-pref-library-source-summary]').textContent(), '电影 5 · 剧集 6 · 动画 5 · 番号 2')
  assert.match(await prefsRoot.textContent() ?? '', /优先读取本地 NFO 已开启/)
  assert.match(await prefsRoot.locator('[data-pref-library-pending]').textContent() ?? '', /当前有 1 项待处理/)
  await capture?.('library-prefs-overview')

  const autoMatch = prefsRoot.locator('[data-pref-auto-match]')
  assert.equal(await autoMatch.isChecked(), true)
  await autoMatch.click()
  await waitForToast(page, '已关闭自动匹配新视频')
  assert.equal(await autoMatch.isChecked(), false)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('115Master_user_settings') || '{}').autoMatchNewVideos), false)
  await autoMatch.click()
  await waitForToast(page, '已开启自动匹配新视频')
  assert.equal(await autoMatch.isChecked(), true)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('115Master_user_settings') || '{}').autoMatchNewVideos), true)

  const scopeSummary = prefsRoot.locator('[data-pref-library-scope-summary]')
  let scopePage = await openScopeSubpage()
  assert.equal(await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').isChecked(), true)
  await scopePage.locator('[data-pref-scope-mode] input[value="all"]').click()
  await capture?.('library-prefs-scope')
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await waitForToast(page, '扫描范围已保存')
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '整个网盘')
  await waitForLibraryScanToSettle(page)

  scopePage = await openScopeSubpage()
  await selectMovieFolder(scopePage)
  await scopePage.locator('[data-action="pref-scope-cancel"]').click()
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '整个网盘', '取消扫描范围修改不应保存草稿')

  scopePage = await openScopeSubpage()
  await selectMovieFolder(scopePage)
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await waitForToast(page, '扫描范围已保存')
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '已选 1 个目录')
  await waitForLibraryScanToSettle(page)

  await prefsRoot.locator('[data-action="replay-onboarding"]').click()
  await settings.waitFor({ state: 'hidden' })
  const preview = page.locator('[data-app-library-onboarding][data-preview="true"]')
  await preview.waitFor()
  assert.match(await preview.locator('[data-app-lib-preview-note]').textContent() ?? '', /这是开启引导的预览/)
  assert.equal(await page.locator('[data-app-library-toolbar] #libSearchInput').count(), 0, '预览态不应显示搜索框')
  assert.equal(await preview.locator('[data-action="onb-enable"]').count(), 0)
  const previewReturn = preview.locator('[data-action="preview-return"]')
  assert.match(await previewReturn.textContent() ?? '', /返回影库/)
  await capture?.('library-onboarding-preview')
  await previewReturn.click()
  await preview.waitFor({ state: 'detached' })
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await libraryBadgeText(page), '1', '重新查看开启引导不应改动影库或待匹配状态')
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 8)

  await openLibraryPreferences()
  assert.equal(await prefsRoot.locator('[data-pref-library-source-summary]').textContent(), '电影 5 · 剧集 6 · 动画 5 · 番号 2')
  await prefsRoot.locator('[data-action="pref-goto-sources"]').click()
  const movieBlock = settings.locator('[data-cat-block="movie"]')
  await movieBlock.waitFor()
  const chainText = async category => (await settings.locator(`[data-cat-chain="${category}"]`).textContent() ?? '').replace(/\s+/g, '')
  const waitChain = (category, expected) => page.waitForFunction(({ category, expected }) => {
    const chain = document.querySelector(`[data-cat-chain="${category}"]`)
    return chain?.textContent?.replace(/\s+/g, '') === expected
  }, { category, expected })
  const openAdjust = async (category, label) => {
    await settings.locator(`[data-cat-block="${category}"]`).getByRole('button', { name: '调整', exact: true }).click()
    const panel = settings.getByRole('region', { name: `${label}来源顺序`, exact: true })
    await panel.waitFor()
    return panel
  }
  assert.equal(await chainText('movie'), '豆瓣→Cinemeta→IMDb→Bangumi→JustWatch')
  assert.equal(await chainText('tv_episode'), '豆瓣→Cinemeta→IMDb→TVmaze→Bangumi→JustWatch')
  assert.equal(await chainText('anime'), 'Bangumi→AniList→豆瓣→JustWatch→IMDb')
  assert.equal(await chainText('jav_code'), 'JavDB→JavBus')
  await capture?.('library-prefs-sources')

  const moviePanel = await openAdjust('movie', '电影')
  const justWatchSwitch = moviePanel.getByRole('switch', { name: '启用 JustWatch', exact: true })
  await justWatchSwitch.click()
  await waitChain('movie', '豆瓣→Cinemeta→IMDb→Bangumi')
  assert.equal(await chainText('tv_episode'), '豆瓣→Cinemeta→IMDb→TVmaze→Bangumi→JustWatch', '关闭电影来源不应影响剧集')
  await moviePanel.getByRole('switch', { name: '启用 JustWatch', exact: true }).click()
  await waitChain('movie', '豆瓣→Cinemeta→IMDb→Bangumi→JustWatch')

  const dragHandle = moviePanel.getByRole('button', { name: /^电影，豆瓣，第 1 位，拖动排序$/ })
  await dragHandle.scrollIntoViewIfNeeded()
  const firstBox = await dragHandle.boundingBox()
  const secondBox = await moviePanel.getByRole('button', { name: /^电影，Cinemeta，第 2 位，拖动排序$/ }).boundingBox()
  assert.ok(firstBox && secondBox)
  const dragX = firstBox.x + firstBox.width / 2
  await page.mouse.move(dragX, firstBox.y + firstBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(dragX, secondBox.y + secondBox.height * 0.7, { steps: 10 })
  await page.mouse.up()
  await waitChain('movie', 'Cinemeta→豆瓣→IMDb→Bangumi→JustWatch')
  const reset = moviePanel.getByRole('button', { name: '恢复默认', exact: true })
  assert.equal(await reset.isEnabled(), true, '调序后恢复默认应可用')
  await reset.click()
  await waitChain('movie', '豆瓣→Cinemeta→IMDb→Bangumi→JustWatch')
  assert.equal(await reset.isDisabled(), true)
  await movieBlock.getByRole('button', { name: '收起', exact: true }).click()
  assert.equal(await settings.getByRole('region', { name: '电影来源顺序', exact: true }).count(), 0)

  const keyGroup = settings.getByRole('region', { name: '需要 Key', exact: true })
  const tmdb = keyGroup.locator('[data-source-config="TMDB"]')
  await tmdb.getByRole('button', { name: '填写 Key', exact: true }).click()
  const tmdbInput = tmdb.getByLabel('API Read Access Token', { exact: true })
  await tmdbInput.waitFor()
  await tmdb.getByRole('button', { name: '保存并连接', exact: true }).click()
  await tmdb.getByText('请先填写 API Read Access Token。', { exact: true }).waitFor()
  await tmdbInput.fill('mock-tmdb-token')
  await tmdb.getByRole('button', { name: '保存并连接', exact: true }).click()
  await tmdb.getByText('已连接', { exact: true }).waitFor({ timeout: 10_000 })
  await waitChain('movie', '豆瓣→Cinemeta→IMDb→Bangumi→JustWatch→TMDB')
  await waitChain('tv_episode', '豆瓣→Cinemeta→IMDb→TVmaze→Bangumi→JustWatch→TMDB')
  await waitChain('anime', 'Bangumi→AniList→豆瓣→JustWatch→IMDb→TMDB')
  await waitChain('jav_code', 'JavDB→JavBus')

  await libraryNavButton.click()
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-source-summary]').textContent(), '电影 6 · 剧集 7 · 动画 6 · 番号 2')
  await prefsRoot.locator('[data-action="pref-goto-sources"]').click()
  await movieBlock.waitFor()
  await tmdb.getByRole('button', { name: '管理', exact: true }).click()
  await tmdb.getByRole('button', { name: '移除 Key', exact: true }).click()
  await tmdb.getByRole('button', { name: '填写 Key', exact: true }).waitFor()
  await waitChain('movie', '豆瓣→Cinemeta→IMDb→Bangumi→JustWatch')
  await waitChain('tv_episode', '豆瓣→Cinemeta→IMDb→TVmaze→Bangumi→JustWatch')
  await waitChain('anime', 'Bangumi→AniList→豆瓣→JustWatch→IMDb')
  await libraryNavButton.click()
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-source-summary]').textContent(), '电影 5 · 剧集 6 · 动画 5 · 番号 2')

  await prefsRoot.locator('[data-action="open-library-disable-modal"]').click()
  const disableDialog = page.getByRole('dialog', { name: '关闭影库？', exact: true })
  await disableDialog.waitFor()
  const disableBody = await disableDialog.locator('[data-pref-confirm-body="disable"]').textContent() ?? ''
  assert.match(disableBody, /保留/)
  assert.match(disableBody, /已匹配的影片与海报/)
  assert.match(disableBody, /扫描范围/)
  assert.match(disableBody, /停止/)
  await capture?.('library-prefs-disable-confirm')
  await disableDialog.locator('[data-action="pref-modal-cancel"]').click()
  await disableDialog.waitFor({ state: 'hidden' })
  assert.equal(await settings.isVisible(), true, '取消关闭应留在偏好设置')
  assert.equal(await page.locator('[data-app-library-onboarding]').count(), 0)

  await prefsRoot.locator('[data-action="open-library-disable-modal"]').click()
  await disableDialog.waitFor()
  await disableDialog.locator('[data-action="pref-modal-confirm"]').click()
  await settings.waitFor({ state: 'hidden' })
  await waitForToast(page, '影库已关闭，数据保留')
  let onboarding = page.locator('[data-app-library-onboarding]')
  await onboarding.waitFor()
  assert.equal(await onboarding.getAttribute('data-preview'), null)
  assert.equal(await onboarding.locator('[data-app-lib-preview-note]').count(), 0)
  assert.equal(await onboarding.locator('[data-app-lib-onb-scope-choice] input[value="folders"]').isChecked(), true, '关闭影库应保留已选扫描范围')
  assert.equal(await onboarding.locator('[data-app-lib-onb-selected]').textContent(), '已选 1 个目录')
  assert.equal(await libraryBadgeText(page), '')
  assert.equal(await activeNavText(page), '影库')
  await capture?.('library-disabled-onboarding')

  await onboarding.locator('[data-action="onb-enable"]').click()
  const panel = page.locator('[data-media-library-panel]')
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await panel.locator('[data-ml-prefs-link]').click()
  await settings.waitFor()
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录')

  await prefsRoot.locator('[data-action="open-library-clear-modal"]').click()
  const clearDialog = page.getByRole('dialog', { name: '清空影库数据？', exact: true })
  await clearDialog.waitFor()
  const clearBody = await clearDialog.locator('[data-pref-confirm-body="clear"]').textContent() ?? ''
  assert.match(clearBody, /匹配记录 11 条/)
  assert.match(clearBody, /扫描范围设置为默认/)
  assert.match(clearBody, /不受影响/)
  assert.match(clearBody, /115 网盘里的视频与字幕文件/)
  await capture?.('library-prefs-clear-confirm')
  await clearDialog.locator('[data-action="pref-modal-cancel"]').click()
  await clearDialog.waitFor({ state: 'hidden' })
  assert.equal(await settings.isVisible(), true, '取消清空应留在偏好设置')
  assert.equal(await panel.isVisible(), true, '取消清空不应关闭扫描面板')

  await prefsRoot.locator('[data-action="open-library-clear-modal"]').click()
  await clearDialog.waitFor()
  await clearDialog.locator('[data-action="pref-modal-confirm"]').click()
  await settings.waitFor({ state: 'hidden' })
  await waitForToast(page, '影库数据已清空，网盘文件未受影响')
  await panel.waitFor({ state: 'hidden' })
  onboarding = page.locator('[data-app-library-onboarding]')
  await onboarding.waitFor()
  assert.equal(await onboarding.locator('[data-app-lib-preview-note]').count(), 0)
  assert.equal(await onboarding.locator('[data-app-lib-onb-scope-choice] input[value="all"]').isChecked(), true, '清空数据后扫描范围应恢复默认整个网盘')
  assert.equal(await libraryBadgeText(page), '')
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0)
  await capture?.('library-cleared-onboarding')
  process.stdout.write('影库偏好、扫描范围保存取消、自动匹配、重新查看引导、影片外部源全流程、关闭与清空二次确认通过。\n')
}

export async function verifyLibrary(page, _context, origin, capture) {
  await verifyOnboardingAndScan(page, origin, capture)
  await verifyHomeContent(page, origin, capture)
  await verifyCinemaKeyboard(page, origin, capture)
  await verifySingleDetail(page, capture)
  await verifyImmersiveDetailAndLocate(page, origin, capture)
  await verifyThemeAndRecords(page, origin, capture)
  await verifyPreferencesAndLifecycle(page, capture)
}
