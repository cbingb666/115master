import assert from 'node:assert/strict'
import process from 'node:process'

const HOME_READY_TIMEOUT = 30_000

async function waitForToast(page, text) {
  await page.locator('.ui-toast__title-text').filter({ hasText: text }).first().waitFor({ timeout: 5_000 })
}

function fileNav(page) {
  return page.getByRole('navigation', { name: '文件与播放', exact: true })
}

function libraryNav(page) {
  return page.getByRole('navigation', { name: '影库', exact: true })
}

async function openScanPanel(page) {
  await page.getByRole('button', { name: '更多选项', exact: true }).click()
  await page.getByRole('button', { name: '扫描与匹配', exact: true }).click()
  await page.locator('[data-media-library-panel]').waitFor()
}

async function activeNavText(page) {
  return await page.evaluate(() => {
    const links = [...document.querySelectorAll('nav[aria-label="文件与播放"] a[aria-current="page"], nav[aria-label="影库"] a[aria-current="page"]')]
    const visible = links.find(element => element.getClientRects().length > 0) ?? links[0]
    const badge = visible?.querySelector('[data-app-menu-library-badge]')?.textContent ?? ''
    const text = (visible?.textContent ?? '').replace(/\s+/g, ' ')
    return (badge ? text.replace(badge, '') : text).trim()
  })
}

async function libraryBadgeText(page) {
  return await page.evaluate(() => {
    const badge = [...document.querySelectorAll('nav[aria-label="影库"] [data-app-menu-library-badge]')]
      .find(element => element.getClientRects().length > 0)
    return badge?.getAttribute('aria-label')?.split('，')[0] ?? (badge?.textContent ?? '').trim()
  })
}

async function openSiderPreferences(page) {
  await page.locator('[data-app-sider] button[aria-label="偏好设置"]').click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.waitFor()
  return settings
}

async function verifyOnboardingAndScan(page, origin, capture) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}/?mlDelay=600&recent=library#/library`)
  const onboarding = page.locator('[data-app-library-onboarding]')
  await onboarding.waitFor()
  await onboarding.getByRole('heading', { name: '网盘里的视频，自动变成一座影库', exact: true }).waitFor()
  assert.equal(await onboarding.locator('.lib-onb-eyebrow').textContent(), '影库 · 第一次开启')
  const steps = (await onboarding.locator('.lib-onb-steps li').allTextContents()).map(text => text.replace(/\s+/g, ''))
  assert.deepEqual(steps, ['01扫描网盘里的视频', '02匹配海报、评分与简介', '03在影库里看到它们'], '开启引导应展示三步时间线')
  assert.match(await onboarding.locator('.lib-onb-note').textContent() ?? '', /只读取文件，不移动、不重命名。/)
  assert.equal(await onboarding.locator('.lib-onb-fan').count(), 3, '开场应展示三张扇形海报')
  assert.equal(await onboarding.locator('.lib-onb-mini').count(), 0, '开启引导不应再使用小卡片')
  assert.equal(await onboarding.locator('[data-onb-src-cat]').count(), 0, '开启引导不再列出来源链')
  assert.equal(await onboarding.locator('[data-action="onb-sources"]').count(), 0, '开启引导不再有来源设置入口')
  assert.equal(await activeNavText(page), '影库', '侧栏影库应处于选中状态')

  assert.deepEqual((await fileNav(page).getByRole('link').allTextContents()).map(text => text.replace(/\s+/g, ' ').trim()), ['全部文件', '收藏', '最近播放', '回收站'], '文件组顺序应固定')
  assert.deepEqual((await libraryNav(page).getByRole('link').allTextContents()).map(text => text.replace(/\s+/g, ' ').trim()), ['影库'], '影库应单独成组')
  assert.equal(await page.locator('[data-app-library-toolbar] [data-app-location-capsule] h1').textContent(), '影库')
  assert.equal(await page.locator('#libSearchInput').count(), 0, '未开启影库时不显示搜索框')
  assert.equal(await page.locator('[data-app-library-toolbar] [data-action="lib-sort-menu"]').count(), 0)
  assert.equal(await page.locator('[data-app-library-toolbar] [data-action="open-panel"]').count(), 0)
  assert.equal(await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').count(), 0, '正常状态工具栏不应出现偏好齿轮')
  assert.equal(await page.locator('[data-app-sider] button[aria-label="偏好设置"]').count(), 1, '偏好设置唯一入口应在侧栏底部')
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
    const badge = [...document.querySelectorAll('nav[aria-label="影库"] [data-app-menu-library-badge]')]
      .find(element => element.getClientRects().length > 0)
    return /^(?:\d+%|扫描中)$/.test((badge?.textContent ?? '').trim())
  }, undefined, { timeout: 3_000 })

  const panel = page.locator('[data-media-library-panel]')
  await page.locator('[data-app-lib-first-match] button').click()
  await page.locator('.lib-match-progress').getByText('收起').click()
  await openScanPanel(page)
  await panel.waitFor()
  await panel.getByRole('heading', { name: '扫描与匹配', exact: true }).waitFor()
  await panel.locator('[data-ml-view="building"]').waitFor()
  await scanBadgePromise
  await panel.locator('[data-ml-pause-btn]').waitFor({ timeout: 15_000 })
  assert.match(await panel.locator('[data-ml-progress-count]').textContent() ?? '', /已处理 \d+ \/ 11 个视频/)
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
  assert.equal(await page.locator('[data-app-lib-scan-banner]').count(), 0)
  await page.locator('#rail-all [data-film]').first().waitFor({ timeout: 15000 })
  await page.locator('[data-app-lib-hero]').waitFor()
  await capture?.('library-scanning')
  await openScanPanel(page)
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  const syncNow = panel.locator('[data-ml-sync-now-btn]')
  const done = panel.locator('[data-ml-close-btn]')
  await syncNow.waitFor()
  await done.waitFor()
  const issue = panel.locator('[data-ml-issue-strip]')
  await issue.waitFor()
  await panel.getByRole('heading', { name: '1 个视频需要确认', exact: true }).waitFor()
  await panel.getByText('另有 1 个视频正在等待来源。', { exact: true }).waitFor()
  assert.equal(await issue.textContent(), '需要确认1')
  await capture?.('library-scan-complete-panel')

  await syncNow.click()
  await waitForToast(page, '已开始同步，正在检查新增视频')
  await syncNow.waitFor({ timeout: HOME_READY_TIMEOUT })
  await done.click()
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 7, undefined, { timeout: HOME_READY_TIMEOUT })
  assert.equal(await page.locator('[data-app-lib-pending-banner]').count(), 0, '通栏待匹配警告条应已移除')
  assert.equal(await libraryBadgeText(page), '2 项待处理', '侧栏待处理数量应为 2 项待处理')
  await page.locator('.lib-detail-more > .lib-match-dot').waitFor()
}

async function verifyHomeContent(page, origin, capture) {
  const hero = page.locator('[data-app-lib-hero]')
  await hero.getByRole('heading', { name: '星际远航', exact: true }).waitFor()
  assert.equal(await hero.getAttribute('data-hero-film'), 'douban:mock_interstellar', 'hero 默认取评分最高影片')
  const picks = hero.locator('[data-action="hero-pick"]')
  assert.deepEqual(await picks.evaluateAll(items => items.map(item => item.getAttribute('aria-label'))), ['星际远航', '环星纪', '潮汐来信'], 'hero 应取评分 top3 作为切换缩略图')
  assert.equal(await picks.first().getAttribute('aria-pressed'), 'true')
  const heroText = await hero.textContent() ?? ''
  for (const text of ['2026', '9.1', 'Voyage Beyond', '科幻', '冒险', '深空勘测队'])
    assert.ok(heroText.includes(text), `hero 应显示 ${text}`)
  assert.equal(heroText.includes('★'), false, 'hero 不应显示星标')
  assert.equal(await hero.getByRole('button', { name: '立即播放', exact: true }).count(), 1)
  assert.equal(await hero.getByRole('button', { name: '打开《星际远航》详情', exact: true }).count(), 1)
  assert.match(await hero.locator('.lib-hero__bg').evaluate(el => getComputedStyle(el).backgroundImage), /\/mock-assets\/films\//, 'hero 应有全幅背景图')
  const heroMetrics = await hero.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const pageRect = el.closest('.lib-page')?.getBoundingClientRect()
    const bg = el.querySelector('.lib-hero__bg')
    const ambient = el.closest('.hero-wrap')?.querySelector('.lib-hero__ambient')
    const bgStyle = getComputedStyle(bg)
    const ambientStyle = ambient ? getComputedStyle(ambient) : null
    return {
      height: rect.height,
      x: rect.x,
      width: rect.width,
      pageX: pageRect?.x ?? 0,
      pageWidth: pageRect?.width ?? 0,
      radius: getComputedStyle(el).borderRadius,
      bgHeight: bg.getBoundingClientRect().height,
      bgSize: bgStyle.backgroundSize,
      bgImage: bgStyle.backgroundImage,
      bgMask: bgStyle.maskImage || bgStyle.webkitMaskImage,
      ambientDisplay: ambientStyle?.display,
      ambientFilter: ambientStyle?.filter,
      ambientImage: ambientStyle?.backgroundImage,
    }
  })
  assert.equal(Math.round(heroMetrics.height), 400, '1440px 窗口下的常规首页 hero 高度应为 400px')
  assert.equal(Math.round(heroMetrics.x), Math.round(heroMetrics.pageX), '首页 hero 应全幅无侧边距')
  assert.ok(heroMetrics.width >= heroMetrics.pageWidth - 1, `首页 hero 应铺满内容区，实际 ${heroMetrics.width}/${heroMetrics.pageWidth}`)
  assert.equal(heroMetrics.radius, '0px', '首页 hero 不应有圆角')
  assert.ok(heroMetrics.bgHeight >= 619, `hero 背景层应延伸到 hero 下方 240px，实际 ${heroMetrics.bgHeight}`)
  assert.match(heroMetrics.bgSize, /auto/, 'hero 背景层应按高度比例铺排')
  assert.match(heroMetrics.bgMask, /linear-gradient/, 'hero 背景应使用长渐隐遮罩')
  assert.notEqual(heroMetrics.ambientDisplay, 'none', 'hero 下方应显示环境光层')
  assert.match(heroMetrics.ambientFilter, /blur\(36px\)/, '环境光层应模糊同一主图')
  assert.match(heroMetrics.ambientImage, /\/mock-assets\/films\//, '环境光层应引用主图作为色调来源')

  const toolbar = page.locator('[data-app-library-toolbar]')
  assert.equal(await toolbar.locator('.ui-header__content').count(), 1, '工具栏应复用 Header 结构')
  assert.equal(await toolbar.locator('[data-app-location-capsule]').count(), 1, '左侧应使用 LocationCapsule')
  const toolbarMetrics = await toolbar.evaluate((el) => {
    const capsule = el.querySelector('[data-app-location-capsule]')?.getBoundingClientRect()
    const search = el.querySelector('.lib-search')?.getBoundingClientRect()
    const actions = el.querySelector('.lib-toolbar__actions')
    const buttons = [...(actions?.children ?? [])].map(child => child.getBoundingClientRect())
    const icons = [...el.querySelectorAll('.lib-toolbar__actions svg')].map(svg => svg.getBoundingClientRect())
    return {
      capsule: capsule && { height: capsule.height },
      search: search && { height: search.height, width: search.width },
      gap: actions ? getComputedStyle(actions).gap : '',
      buttons: buttons.map(rect => ({ height: rect.height, width: rect.width })),
      icons: icons.map(rect => ({ height: rect.height, width: rect.width })),
    }
  })
  assert.equal(Math.round(toolbarMetrics.capsule.height), 40, 'LocationCapsule 应为 40px 高')
  assert.equal(Math.round(toolbarMetrics.search.height), 40, '搜索框应为 40px 高')
  assert.equal(Math.round(toolbarMetrics.search.width), 300, '搜索框应为 300px 宽')
  assert.equal(toolbarMetrics.gap, '4px', '操作按钮间距应为 4px')
  assert.equal(toolbarMetrics.buttons.length, 3)
  assert.ok(toolbarMetrics.buttons.every(rect => Math.round(rect.height) === 40), '操作按钮应保留 40px 高的点击区域')
  assert.deepEqual(toolbarMetrics.icons.map(rect => Math.round(rect.width)), [20, 16])
  const scan = toolbar.getByRole('button', { name: /^扫描管理/ })
  assert.equal(await scan.textContent(), '扫描管理')
  assert.equal(await toolbar.getByRole('button', { name: '进入沉浸模式' }).textContent(), '沉浸')

  const rails = page.locator('[data-rail-sec]')
  await page.locator('#rail-favorites').waitFor()
  assert.deepEqual(await rails.locator('.lib-sec-head h2').allTextContents(), ['继续观看', '最近加入', '最近收藏', '高分推荐'])
  assert.equal(await page.locator('[data-rail-sec="cw"] .lib-sec-sub').count(), 0, '继续观看不应带重复副标题')
  assert.equal(await page.locator('[data-rail-sec="all"] .lib-sec-sub').count(), 0, '最近加入不应带重复副标题')
  assert.equal(await page.locator('[data-rail-sec="top"] .lib-sec-sub').count(), 0, '高分推荐不应再显示 8 分以上')
  const sectionHeadMetrics = await page.locator('[data-rail-sec="top"] .lib-sec-head').evaluate((el) => {
    const title = el.querySelector('h2')
    const count = el.querySelector('.lib-sec-cnt')
    const nav = el.querySelector('.lib-rail-nav button')
    return {
      fontSize: getComputedStyle(title).fontSize,
      fontWeight: getComputedStyle(title).fontWeight,
      countHeight: count?.getBoundingClientRect().height,
      countRadius: count ? getComputedStyle(count).borderRadius : '',
      navWidth: nav?.getBoundingClientRect().width,
      navHeight: nav?.getBoundingClientRect().height,
    }
  })
  assert.equal(sectionHeadMetrics.fontSize, '18px')
  assert.equal(sectionHeadMetrics.fontWeight, '650')
  assert.equal(Math.round(sectionHeadMetrics.countHeight), 22, '数量胶囊高度应为 22px')
  assert.equal(sectionHeadMetrics.countRadius, '999px')
  assert.equal(Math.round(sectionHeadMetrics.navWidth), 30, '轨道箭头应为 30px')
  assert.equal(Math.round(sectionHeadMetrics.navHeight), 30, '轨道箭头应为 30px')
  const firstPoster = page.locator('#rail-all .lib-pcard').first()
  const posterMetrics = await firstPoster.evaluate((el) => {
    const title = el.querySelector('.lib-pcard__title')
    const meta = el.querySelector('.lib-pcard__meta')
    const rate = el.querySelector('.lib-pcard__rate')
    const art = el.querySelector('.lib-pcard__art')
    const titleStyle = getComputedStyle(title)
    const rateRect = rate?.getBoundingClientRect()
    const artRect = art?.getBoundingClientRect()
    return {
      rateText: rate?.textContent?.replace(/\s+/g, ''),
      rateOpacity: rate ? getComputedStyle(rate).opacity : '',
      rateBelowArt: Boolean(rateRect && artRect && rateRect.top >= artRect.bottom),
      metaText: meta?.textContent ?? '',
      whiteSpace: titleStyle.whiteSpace,
      textOverflow: titleStyle.textOverflow,
      lineHeight: Number.parseFloat(titleStyle.lineHeight),
      titleHeight: title.getBoundingClientRect().height,
    }
  })
  assert.match(posterMetrics.rateText ?? '', /^\d\.\d分$/, '海报信息应显示评分')
  assert.equal(posterMetrics.rateOpacity, '1', '评分章应始终可见')
  assert.equal(posterMetrics.rateBelowArt, true, '评分应放在封面下方的信息栏')
  assert.equal(posterMetrics.metaText.includes('分'), false, '单行 meta 不应再混入评分')
  assert.equal(posterMetrics.whiteSpace, 'nowrap', '海报标题应保持单行')
  assert.equal(posterMetrics.textOverflow, 'ellipsis', '长片名应支持省略显示')
  assert.ok(posterMetrics.titleHeight <= posterMetrics.lineHeight + 1, '海报标题高度应保持单行')
  const cwCard = page.locator('#rail-cw .lib-cwcard').first()
  await cwCard.waitFor()
  assert.match(await cwCard.locator('.lib-cwcard__meta').textContent() ?? '', /已看 3%/)
  assert.match(await cwCard.locator('.lib-cwcard__meta').textContent() ?? '', /还剩 \d+ 分钟/)
  assert.equal(await cwCard.locator('.lib-card-play').getAttribute('aria-label'), '播放 潮汐来信')
  assert.equal(await page.locator('#rail-top .lib-pcard').count(), 6, '高分推荐轨道应包含 8 分以上 6 部影片')
  await page.waitForFunction(() => [...document.querySelectorAll('.lib-pcard img, .lib-cwcard img')]
    .filter(img => img.getBoundingClientRect().top < innerHeight)
    .every(img => img.complete && img.naturalWidth > 0), undefined, { timeout: 10_000 })

  await page.mouse.move(8, 8)
  await page.waitForFunction(() => {
    const play = document.querySelector('#rail-cw .lib-card-play')
    return play && getComputedStyle(play).opacity === '0'
  }, undefined, { timeout: 3_000 })
  await cwCard.hover()
  await page.waitForFunction(() => {
    const play = document.querySelector('#rail-cw .lib-card-play')
    return play && parseFloat(getComputedStyle(play).opacity) > 0.95
  }, undefined, { timeout: 3_000 })
  await capture?.('library-home-cw-hover')
  await cwCard.locator('.lib-card-play').click()
  await page.waitForURL(/#\/video\/mock-tide/)
  assert.match(page.url(), /\?t=\d+/, '继续观看应把上次进度交给现有播放器')
  await page.locator('video').first().waitFor({ timeout: 15_000 })
  assert.equal(await page.locator('[data-app-library-cinema]').count(), 0, '播放应直接交给现有播放器，不再有影厅壳')
  assert.equal(await page.locator('.lib-cinema').count(), 0)
  await page.goBack()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 7, undefined, { timeout: 15_000 })

  const posterPlay = page.locator('#rail-all .lib-pcard .lib-card-play').first()
  assert.match(await posterPlay.getAttribute('aria-label') ?? '', /^播放 /)
  await page.mouse.move(8, 8)
  await page.locator('#rail-all .lib-pcard').first().hover()
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('#rail-all .lib-pcard .lib-card-play')).opacity) > 0.95, undefined, { timeout: 3_000 })
  await capture?.('library-home-poster-hover')
  await page.mouse.move(8, 8)

  await picks.nth(1).click()
  await hero.getByRole('heading', { name: '环星纪', exact: true }).waitFor()
  assert.equal(await hero.getAttribute('data-hero-film'), 'douban:mock_orbital_chronicle', '点击缩略图应切换 hero')
  assert.equal(await picks.nth(1).getAttribute('aria-pressed'), 'true')
  await page.waitForFunction(() => document.querySelectorAll('.lib-hero__bg').length === 1 && document.querySelectorAll('.lib-hero__ambient').length === 1)
  const switchedArt = await page.locator('.lib-hero__bg').evaluate(el => getComputedStyle(el).backgroundImage)
  assert.notEqual(switchedArt, heroMetrics.bgImage, '切换 hero 后背景图应更新')
  assert.match(await page.locator('.lib-hero__ambient').evaluate(el => getComputedStyle(el).backgroundImage), /\/mock-assets\/films\//, '切换 hero 后环境光应跟随新主图')
  assert.match(await page.locator('.lib-hero__ambient').evaluate(el => getComputedStyle(el).webkitMaskImage || getComputedStyle(el).maskImage), /linear-gradient/, '环境光层应有长渐隐遮罩')
  assert.match(await hero.textContent() ?? '', /8\.9 分/)
  await picks.first().click()
  await hero.getByRole('heading', { name: '星际远航', exact: true }).waitFor()

  const filterButtons = page.locator('.lib-filters [data-action="lib-filter-menu"]')
  assert.equal(await filterButtons.count(), 2, '更多题材和网盘标签保留独立下拉')
  assert.deepEqual(await filterButtons.locator('.lib-flt-btn__label').allTextContents(), ['更多题材', '网盘标签'])
  assert.equal(await page.locator('[data-action="lib-cat"], [data-action="lib-genre"], [data-action="lib-tag"]').count(), 0, '筛选选项不应平铺成一行')
  assert.equal(await page.locator('.lib-filters .lib-flt-clear').count(), 0, '未筛选时不显示清除')

  const categories = page.getByRole('navigation', { name: '影库分类' })
  const categoryTv = categories.getByRole('button', { name: '剧集', exact: true })
  assert.equal(await categories.locator('[aria-current="page"]').getAttribute('data-category'), 'all')
  await capture?.('library-filter-category')
  await categoryTv.click()
  assert.equal(await categoryTv.getAttribute('aria-current'), 'page')
  await page.locator('.lib-results').waitFor()
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0, '筛选时收起 hero')
  const emptyState = page.locator('.lib-results .lib-empty-state')
  await emptyState.waitFor()
  assert.equal(await emptyState.locator('.empty-eyebrow').textContent(), '筛选结果')
  assert.equal(await emptyState.locator('h3').textContent(), '没有符合条件的影片')
  assert.equal(await emptyState.locator('.empty-poster').count(), 3, '空态应展示三张海报扇形')
  assert.equal(await emptyState.locator('.empty-art__icon').count(), 1, '空态应展示图标圆章')
  assert.match(await emptyState.locator('[data-chip="cat"]').textContent() ?? '', /分类：剧集/)
  assert.equal(await emptyState.locator('.empty-actions [data-action="clear-filters"]').textContent().then(text => text?.trim()), '清除筛选')
  const emptyMetrics = await emptyState.evaluate((el) => {
    const style = getComputedStyle(el)
    return { radius: style.borderTopLeftRadius, border: style.borderTopWidth, overflow: style.overflow, background: style.backgroundImage }
  })
  assert.ok(Number.parseFloat(emptyMetrics.radius) >= 20, '空态玻璃面板应使用大圆角')
  assert.equal(emptyMetrics.border, '1px', '空态面板应有发丝描边')
  assert.equal(emptyMetrics.overflow, 'hidden')
  assert.notEqual(emptyMetrics.background, 'none')
  await capture?.('library-filter-empty')
  assert.equal(await page.locator('.lib-filters [data-action="lib-filter-menu"].is-set').count(), 0)
  await emptyState.locator('[data-chip="cat"]').click()
  await page.locator('[data-app-lib-hero]').waitFor()
  await categoryTv.click()
  await emptyState.waitFor()
  await page.locator('.lib-filters [data-action="clear-filters"]').click()
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 7)

  const genreButton = page.locator('[data-action="lib-filter-menu"][data-menu="genre"]')
  await genreButton.click()
  const genrePop = page.locator('.lib-filters [role="listbox"][aria-label="按类型筛选"]')
  await genrePop.waitFor()
  assert.match(await genrePop.locator('[data-val="科幻"]').textContent() ?? '', /科幻\s*3/)
  assert.equal(await genrePop.locator('[data-val="喜剧"]').count(), 0, '不显示未入库的题材')
  await capture?.('library-filter-genre')
  await genrePop.locator('[data-val="科幻"]').click()
  await page.locator('.lib-results').waitFor()
  assert.equal(await page.locator('.lib-poster-grid .lib-pcard').count(), 3, '科幻类型应有 3 部影片')
  const tagButton = page.locator('[data-action="lib-filter-menu"][data-menu="tag"]')
  await tagButton.click()
  const tagPop = page.locator('.lib-filters [role="listbox"][aria-label="按网盘标签筛选"]')
  await tagPop.waitFor()
  assert.match(await tagPop.locator('[data-val="1"]').textContent() ?? '', /演示素材\s*5/)
  assert.match(await tagPop.locator('[data-val="2"]').textContent() ?? '', /待整理\s*2/)
  await tagPop.locator('[data-val="2"]').click()
  await page.waitForFunction(() => document.querySelectorAll('.lib-poster-grid .lib-pcard').length === 1)
  assert.deepEqual(await page.locator('.lib-poster-grid .lib-pcard__title').allTextContents(), ['液态频谱'])
  assert.equal(await page.locator('.lib-filters [data-action="lib-filter-menu"].is-set').count(), 2)
  await page.locator('.lib-flt-clear').click()
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await page.locator('.lib-filters [data-action="lib-filter-menu"].is-set').count(), 0)
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 7)

  const search = page.locator('#libSearchInput')
  await search.fill('潮汐')
  await page.locator('.lib-results').waitFor()
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0, '搜索时收起 hero')
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /筛选结果/)
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /1 部/)
  assert.match(await page.locator('.lib-result-head').textContent() ?? '', /搜索「潮汐」/)
  assert.equal(await page.locator('.lib-filters .lib-flt-clear').count(), 1)
  assert.deepEqual(await page.locator('.lib-poster-grid .lib-pcard__title').allTextContents(), ['潮汐来信'])
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await page.locator('[data-app-lib-hero]').waitFor()
  await search.fill('沈芦')
  await page.locator('.lib-results').waitFor()
  assert.ok(await page.locator('.lib-poster-grid .lib-pcard').count() >= 2, '搜索应匹配演职员')
  await search.fill('')
  await page.locator('[data-app-lib-hero]').waitFor()

  const sortButton = page.locator('[data-app-library-toolbar] [data-action="lib-sort-menu"]')
  assert.equal(await sortButton.getAttribute('aria-label'), '排序：最近加入')
  assert.equal(await sortButton.getAttribute('aria-expanded'), 'false')
  await sortButton.click()
  const sortPop = page.locator('[role="listbox"][aria-label="排序"]')
  await sortPop.waitFor()
  assert.deepEqual((await sortPop.locator('[role="option"]').allTextContents()).map(text => text.replace(/\s+/g, '')), ['最近加入', '评分最高', '年份最新', '标题'])
  assert.equal(await sortPop.locator('.lib-flt-opt.is-on').textContent().then(text => text?.trim()), '最近加入')
  await capture?.('library-sort-menu')
  await page.keyboard.press('Escape')
  await sortPop.waitFor({ state: 'detached' })

  await sortButton.click()
  await sortPop.locator('[data-val="rating"]').click()
  await page.waitForFunction(() => document.querySelector('[data-action="lib-sort-menu"]')?.getAttribute('aria-label') === '排序：评分最高')
  assert.equal(await page.locator('#rail-all .lib-pcard__title').first().textContent(), '星际远航', '评分排序首位应为 9.1 的星际远航')
  assert.equal(await rails.count(), 3, '评分排序时隐藏高分推荐轨道')
  assert.match(await page.locator('[data-rail-sec="all"] .lib-sec-head').textContent() ?? '', /全部影片/)
  await sortButton.click()
  await sortPop.locator('[data-val="year"]').click()
  await page.waitForFunction(() => document.querySelector('[data-action="lib-sort-menu"]')?.getAttribute('aria-label') === '排序：年份最新')
  assert.equal(await rails.count(), 4)
  await sortButton.click()
  await sortPop.locator('[data-val="title"]').click()
  await page.waitForFunction(() => document.querySelector('[data-action="lib-sort-menu"]')?.getAttribute('aria-label') === '排序：标题')
  assert.equal(await page.locator('#rail-all .lib-pcard__title').first().textContent(), '本地演示', '标题排序首位应为本地演示')
  await sortButton.click()
  await sortPop.locator('[data-val="added"]').click()
  await page.waitForFunction(() => document.querySelector('[data-action="lib-sort-menu"]')?.getAttribute('aria-label') === '排序：最近加入')
  assert.equal(await rails.count(), 4)

  assert.equal(await page.locator('.lib-folders').count(), 0, '影库首页应省去按网盘目录区块')
  await capture?.('library-home')
  process.stdout.write('影库首页的主推、影片卡、筛选、搜索和排序通过。\n')

  await page.locator('[data-app-library-toolbar] [data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  assert.equal(await page.locator('html').getAttribute('data-app-immersive'), '1')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false, '沉浸模式应收起侧栏')
  assert.equal(await page.locator('[data-app-task-entry]').isVisible(), false, '沉浸模式应隐藏右下角任务浮钮')
  assert.equal(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).position), 'absolute', '沉浸模式工具栏悬浮在内容上')
  assert.equal(await page.locator('[data-action="toggle-immersive"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-action="toggle-immersive"]').getAttribute('aria-label'), '退出沉浸模式')
  assert.equal(await page.locator('[data-action="toggle-immersive"]').evaluate(el => el.classList.contains('is-on')), true, '沉浸开启后按钮应高亮')
  assert.equal(await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').count(), 1, '沉浸模式工具栏应补上设置图标')
  const immersiveHero = await page.locator('[data-app-lib-hero]').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const pageRect = el.closest('.lib-page')?.getBoundingClientRect()
    const bg = el.querySelector('.lib-hero__bg')
    return {
      height: rect.height,
      x: rect.x,
      width: rect.width,
      pageX: pageRect?.x ?? 0,
      pageWidth: pageRect?.width ?? 0,
      radius: getComputedStyle(el).borderRadius,
      bgHeight: bg.getBoundingClientRect().height,
    }
  })
  assert.equal(Math.round(immersiveHero.height), 420, '沉浸 hero 默认高度应为 420px')
  assert.equal(Math.round(immersiveHero.x), Math.round(immersiveHero.pageX), '沉浸 hero 应全幅无侧边距')
  assert.ok(immersiveHero.width >= immersiveHero.pageWidth - 1, `沉浸 hero 应铺满内容区，实际 ${immersiveHero.width}/${immersiveHero.pageWidth}`)
  assert.equal(immersiveHero.radius, '0px', '沉浸 hero 不应有圆角')
  assert.ok(immersiveHero.bgHeight >= 659, `沉浸 hero 背景层应延伸 240px，实际 ${immersiveHero.bgHeight}`)
  const immersiveTheme = await page.locator('html').getAttribute('data-theme')
  assert.equal(await page.locator('.lib-page').evaluate(el => getComputedStyle(el).colorScheme), immersiveTheme, '沉浸模式应跟随当前全局主题')
  const toolbarColor = await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).color)
  if (immersiveTheme === 'dark')
    assert.equal(toolbarColor, 'rgb(255, 255, 255)', '深色沉浸工具栏文字应为白色')
  else
    assert.notEqual(toolbarColor, 'rgb(255, 255, 255)', '浅色沉浸工具栏文字应随主题变深')
  await capture?.('library-immersive-home')

  await categoryTv.click()
  await page.locator('.lib-results').waitFor()
  assert.equal(await page.locator('[data-app-lib-hero]').count(), 0, '沉浸筛选无结果时应收起 hero')
  assert.equal(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).position), 'absolute', '沉浸筛选时工具栏应继续悬浮')
  const flowMetrics = await page.evaluate(() => {
    const toolbar = document.querySelector('[data-app-library-toolbar]')?.getBoundingClientRect()
    const filters = document.querySelector('.lib-filters')?.getBoundingClientRect()
    return { toolbarBottom: toolbar?.bottom ?? 0, filtersTop: filters?.top ?? 0 }
  })
  assert.ok(flowMetrics.filtersTop >= flowMetrics.toolbarBottom - 1, `沉浸筛选栏不应被工具栏遮挡：${flowMetrics.filtersTop}/${flowMetrics.toolbarBottom}`)
  await capture?.('library-immersive-flow')
  await page.locator('.lib-filters [data-action="clear-filters"]').click()
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await page.locator('.lib-page').evaluate(el => el.classList.contains('lib-page--immersive-flow')), false, '恢复 hero 后应退出沉浸流式布局')
  assert.equal(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).position), 'absolute', '沉浸 hero 恢复后工具栏应重新悬浮')

  await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.waitFor()
  assert.equal(await settings.getByRole('button', { name: '影库', exact: true }).getAttribute('aria-current'), 'page', '沉浸工具栏设置应直达影库分类')
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.app-library-immersive').count(), 1, '关闭偏好设置后应仍处于沉浸模式')
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  assert.equal(await page.locator('html').getAttribute('data-app-immersive'), null)
  await page.locator('[data-app-sider]').waitFor()
  assert.equal(await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').count(), 0)
  assert.equal(await page.locator('[data-action="toggle-immersive"]').evaluate(el => el.classList.contains('is-on')), false)
  process.stdout.write('沉浸模式切换、工具栏设置与侧栏恢复通过。\n')
}

async function setLibraryTheme(page, mode) {
  const settings = await openSiderPreferences(page)
  const nav = settings.getByRole('navigation', { name: '偏好设置分类' })
  await nav.getByRole('button', { name: '浏览', exact: true }).click()
  await settings.getByLabel('主题', { exact: true }).selectOption(mode)
  const expected = mode === 'system'
    ? await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode
  await page.waitForFunction(expectedTheme => (
    document.documentElement.getAttribute('data-theme') === expectedTheme
    && document.getElementById('my-app')?.getAttribute('data-theme') === expectedTheme
  ), expected)
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  await page.waitForTimeout(250)
}

async function setImmersiveLibraryTheme(page, mode) {
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await page.locator('[data-app-library-toolbar] [data-action="open-prefs"]').click()
  await settings.waitFor()
  const nav = settings.getByRole('navigation', { name: '偏好设置分类' })
  await nav.getByRole('button', { name: '浏览', exact: true }).click()
  await settings.getByLabel('主题', { exact: true }).selectOption(mode)
  await page.waitForFunction(expectedTheme => (
    document.documentElement.getAttribute('data-theme') === expectedTheme
    && document.getElementById('my-app')?.getAttribute('data-theme') === expectedTheme
  ), mode)
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  await page.waitForTimeout(300)
}

async function collectLibraryThemeSnapshot(page) {
  return await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const toRgba = (color) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return { r, g, b, a: a / 255 }
    }
    const blend = (over, under) => ({
      r: over.r * over.a + under.r * (1 - over.a),
      g: over.g * over.a + under.g * (1 - over.a),
      b: over.b * over.a + under.b * (1 - over.a),
      a: 1,
    })
    const luminance = ({ r, g, b }) => {
      const [red, green, blue] = [r, g, b].map((value) => {
        const channel = value / 255
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    const contrastRatio = (fg, bg) => {
      const [lighter, darker] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
      return (lighter + 0.05) / (darker + 0.05)
    }
    const pageEl = document.querySelector('.lib-page')
    const pageBase = pageEl ? toRgba(getComputedStyle(pageEl).backgroundColor) : { r: 0, g: 0, b: 0, a: 1 }
    const effectiveBackground = (el) => {
      const stack = []
      for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
        stack.push(node)
        if (node === pageEl)
          break
      }
      let background = pageBase
      for (const node of stack.reverse()) {
        const color = toRgba(getComputedStyle(node).backgroundColor)
        if (color.a > 0)
          background = blend(color, background)
      }
      return background
    }
    const read = (selector) => {
      const el = document.querySelector(selector)
      if (!el)
        return null
      const style = getComputedStyle(el)
      const background = effectiveBackground(el)
      const foreground = blend(toRgba(style.color), background)
      return {
        color: style.color,
        background: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        borderColor: style.borderColor,
        colorScheme: style.colorScheme,
        backgroundLuminance: Number(luminance(background).toFixed(4)),
        contrast: Number(contrastRatio(foreground, background).toFixed(2)),
      }
    }
    const hero = document.querySelector('[data-app-lib-hero]')
    return {
      page: read('.lib-page'),
      toolbar: read('[data-app-library-toolbar]'),
      search: read('.lib-search'),
      searchInput: read('#libSearchInput'),
      fltBtn: read('.lib-filters .lib-flt-btn'),
      fltLabel: read('.lib-filters .lib-flt-btn__label'),
      fltValue: read('.lib-filters .lib-flt-btn__value'),
      fltPop: read('.lib-filters .lib-flt-pop'),
      fltOption: read('.lib-filters .lib-flt-opt.is-on'),
      sortBtn: read('[data-action="lib-sort-menu"]'),
      sortPop: read('.lib-sortwrap .lib-flt-pop'),
      sortOption: read('.lib-sortwrap .lib-flt-opt.is-on'),
      gearBtn: read('[data-action="open-prefs"]'),
      immersiveBtn: read('[data-action="toggle-immersive"]'),
      heroBg: read('.lib-hero__bg'),
      heroShade: read('.lib-hero__shade'),
      heroTitle: read('.lib-hero h1'),
      heroGhost: read('.lib-hero .lib-btn--ghost'),
      heroCta: read('.lib-hero .lib-btn--hero'),
      heroHeight: hero ? Math.round(hero.getBoundingClientRect().height) : null,
      secTitle: read('[data-rail-sec="cw"] .lib-sec-head h2'),
      secCount: read('[data-rail-sec="cw"] .lib-sec-cnt'),
      railNav: read('[data-rail-sec="all"] [data-action="rail-scroll"][data-dir="1"]'),
      posterArt: read('#rail-all .lib-pcard__art'),
      posterBadge: read('#rail-all .lib-pcard__badge'),
      posterRate: read('#rail-all .lib-pcard__rate'),
      cwCard: read('#rail-cw .lib-cwcard'),
      cwInfo: read('#rail-cw .lib-cwcard__info'),
      cwTitle: read('#rail-cw .lib-cwcard__title'),
      cwMeta: read('#rail-cw .lib-cwcard__meta'),
      cwProg: read('#rail-cw .lib-cwcard__prog'),
      emptyState: read('.lib-empty-state'),
      emptyIcon: read('.lib-empty-state .empty-art__icon'),
      emptyChip: read('.lib-empty-state .empty-chip'),
      detailPill: read('[data-app-library-detail] .lib-pill'),
      detailTitle: read('[data-app-library-detail] .lib-dt-info h1'),
      detailKicker: read('[data-app-library-detail] .lib-dt-kicker'),
      detailMeta: read('[data-app-library-detail] .lib-dt-meta'),
      detailTag: read('[data-app-library-detail] .lib-dt-tag'),
      detailPlot: read('[data-app-library-detail] .lib-dt-plot'),
      detailPlay: read('[data-app-library-detail] [data-action="detail-play"]'),
      detailLocate: read('[data-app-library-detail] [data-action="locate"]'),
      detailPoster: read('[data-app-library-detail] .lib-dt-poster'),
      detailFilesLink: read('[data-app-library-detail] .lib-dt-files-link'),
      verRow: read('[data-app-library-detail] .ver-row'),
      verPlay: read('[data-app-library-detail] .ver-play'),
      verMeta: read('[data-app-library-detail] .ver-meta'),
    }
  })
}

async function openFilterEmptyState(page) {
  await page.getByRole('navigation', { name: '影库分类' }).getByRole('button', { name: '剧集', exact: true }).click()
  const empty = page.locator('.lib-results .lib-empty-state')
  await empty.waitFor()
  return empty
}

async function clearFilterEmptyState(page) {
  await page.locator('.lib-filters [data-action="clear-filters"]').click()
  await page.locator('[data-app-lib-hero]').waitFor()
  await page.locator('.lib-empty-state').waitFor({ state: 'detached' })
}

async function verifyPinnedFilters(page, capture) {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.getByRole('navigation', { name: '影库分类' }).getByRole('button', { name: '电影', exact: true }).tap()
  await page.locator('[data-app-lib-result-grid]').waitFor()
  await page.locator('[data-app-library-scroll]').evaluate(el => el.scrollTop = 450)
  await page.locator('.lib-toolbar[data-scrolled]').waitFor()
  const hits = await page.evaluate(() => {
    const filters = document.querySelector('.lib-filters')
    const toolbar = document.querySelector('.lib-toolbar')
    return {
      top: filters.getBoundingClientRect().top,
      bottom: toolbar.getBoundingClientRect().bottom,
      usable: innerHeight - filters.getBoundingClientRect().bottom,
      buttons: ['.lib-quick-genres button', '[data-action="lib-filter-menu"][data-menu="genre"]', '[data-action="lib-sort-menu"]'].map((selector) => {
        const button = document.querySelector(selector)
        const { x, y, width, height } = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      }),
    }
  })
  assert.ok(Math.abs(hits.top - hits.bottom) <= 1, '滚动后筛选应贴住头部')
  assert.ok(hits.usable >= 400, '320px 窄屏应为卡片保留可用高度')
  assert.deepEqual(hits.buttons, [true, true, true], '题材和排序应能直接点击')
  await capture?.('library-pinned-filters', page)
  await page.getByRole('button', { name: '高级筛选', exact: true }).tap()
  const advanced = page.getByRole('dialog', { name: '高级筛选', exact: true })
  await advanced.getByRole('button', { name: '关闭', exact: true }).tap()
}

async function verifyNumberPrefix(page, capture) {
  await page.getByRole('navigation', { name: '影库分类' }).getByRole('button', { name: '番号', exact: true }).tap()
  const open = page.getByRole('button', { name: '高级筛选', exact: true })
  await open.tap()
  const advanced = page.getByRole('dialog', { name: '高级筛选', exact: true })
  const picker = page.getByRole('dialog', { name: '番号', exact: true })
  const input = picker.getByRole('textbox', { name: '查找番号' })
  const prefix = picker.getByRole('checkbox', { name: '前缀 DEMO', exact: true })
  await advanced.getByRole('button', { name: '番号', exact: true }).tap()
  await input.fill('ｄｅｍｏ')
  await prefix.tap()
  await picker.getByRole('button', { name: /^完成/ }).tap()
  await advanced.getByRole('button', { name: /^查看/ }).tap()
  await open.tap()
  await advanced.getByRole('button', { name: '番号（1）', exact: true }).tap()
  assert.equal(await input.inputValue(), '')
  assert.equal(await prefix.isChecked(), true)
  await input.fill('没有匹配的编号')
  assert.equal(await prefix.isChecked(), true)
  await capture?.('library-number-prefix-reopen', page)
  await prefix.tap()
  await picker.getByRole('button', { name: /^完成/ }).tap()
  await advanced.getByRole('button', { name: /^查看/ }).tap()
  await page.waitForFunction(() => !location.hash.includes('prefix'))
}

async function verifyResponsivePolish(page, origin, capture) {
  for (const width of [450, 400, 360, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.locator('.lib-page__scroll').evaluate((el) => {
      el.scrollTop = 0
    })
    await page.locator('[data-action="lib-filter-menu"][data-menu="tag"]').click()
    const pop = page.locator('.lib-filters [role="listbox"][aria-label="按网盘标签筛选"]')
    await pop.waitFor()
    const metrics = await pop.evaluate((el) => {
      const label = el.querySelector('.lib-flt-opt__label')
      if (label)
        label.textContent = 'LONG_LABEL_'.repeat(20)
      const rect = el.getBoundingClientRect()
      const scroll = document.querySelector('.lib-page__scroll')
      return {
        left: rect.left,
        right: rect.right,
        scrollScrollWidth: scroll?.scrollWidth ?? 0,
        scrollClientWidth: scroll?.clientWidth ?? 0,
        labelScrollWidth: label?.scrollWidth ?? 0,
        labelClientWidth: label?.clientWidth ?? 0,
        textOverflow: label ? getComputedStyle(label).textOverflow : '',
      }
    })
    assert.ok(metrics.left >= -0.5, `筛选弹层 ${width}px 下不应超出左边界，实际 ${metrics.left}`)
    assert.ok(metrics.right <= width + 0.5, `筛选弹层 ${width}px 下不应超出右边界，实际 ${metrics.right}`)
    assert.ok(metrics.scrollScrollWidth <= metrics.scrollClientWidth + 1, `筛选弹层 ${width}px 下不应横向溢出`)
    assert.equal(metrics.textOverflow, 'ellipsis', '筛选长选项应省略号截断')
    assert.ok(metrics.labelScrollWidth > metrics.labelClientWidth, '筛选长选项应被截断')
    await capture?.(`responsive-filter-${width}`)
    await page.keyboard.press('Escape')
    await pop.waitFor({ state: 'detached' })
  }

  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 })
    await page.locator('.lib-page__scroll').evaluate((el) => {
      el.scrollTop = 0
    })
    const metrics = await page.evaluate(() => {
      const hero = document.querySelector('[data-app-lib-hero]')
      const initialHeight = hero.getBoundingClientRect().height
      const h1 = hero.querySelector('h1')
      h1.textContent = '超长影片标题'.repeat(6)
      const meta = hero.querySelector('.lib-hero__meta')
      for (let i = 0; i < 4; i += 1) {
        const span = document.createElement('span')
        span.textContent = '补充信息'
        meta.append(span)
      }
      const scroll = document.querySelector('.lib-page__scroll')
      scroll.scrollTop = 0
      const heroRect = hero.getBoundingClientRect()
      const bodyRect = hero.querySelector('.lib-hero__body').getBoundingClientRect()
      const kickerRect = hero.querySelector('.lib-hero__kicker').getBoundingClientRect()
      const h1Rect = h1.getBoundingClientRect()
      const scrollRect = scroll.getBoundingClientRect()
      return {
        heroTop: heroRect.top,
        heroHeight: heroRect.height,
        initialHeight,
        bodyTop: bodyRect.top,
        kickerTop: kickerRect.top,
        h1Top: h1Rect.top,
        scrollTop: scrollRect.top,
      }
    })
    assert.ok(metrics.kickerTop >= metrics.scrollTop - 0.5, `hero ${width}px 下 kicker 不应被顶部裁切`)
    assert.ok(metrics.h1Top >= metrics.heroTop - 0.5, `hero ${width}px 下标题不应超出 hero`)
    assert.ok(metrics.bodyTop >= metrics.heroTop - 0.5, `hero ${width}px 下正文不应超出 hero`)
    assert.equal(metrics.heroHeight, metrics.initialHeight, `hero ${width}px 下长内容不应改变高度`)
    await capture?.(`responsive-hero-${width}`)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
  }

  const browser = page.context().browser()
  assert.ok(browser, '需要浏览器实例验证触屏字号')
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const touchPage = await touchContext.newPage()
    await touchPage.goto(`${origin}/?mlDelay=600#/library`)
    const onboarding = touchPage.locator('[data-app-library-onboarding]')
    await onboarding.waitFor({ timeout: HOME_READY_TIMEOUT })
    await onboarding.locator('[data-action="onb-enable"]').click()
    const panel = touchPage.locator('[data-media-library-panel]')
    await touchPage.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
    await openScanPanel(touchPage)
    await panel.waitFor()
    await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
    const close = panel.locator('[data-ml-close-btn]')
    if (await close.isVisible())
      await close.click()
    await panel.waitFor({ state: 'hidden' })
    await touchPage.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
    assert.equal(await touchPage.evaluate(() => matchMedia('(pointer: coarse)').matches), true, '触屏上下文应命中 pointer: coarse')
    const searchFont = await touchPage.locator('#libSearchInput').evaluate(el => getComputedStyle(el).fontSize)
    assert.equal(searchFont, '16px', `触屏搜索框字号应为 16px，实际 ${searchFont}`)
    await verifyPinnedFilters(touchPage, capture)
    await verifyNumberPrefix(touchPage, capture)
    await openScanPanel(touchPage)
    await touchPage.locator('[data-media-library-panel]').waitFor()
    await touchPage.locator('[data-ml-results-btn]').click()
    const auditInput = touchPage.locator('input[data-ml-audit-search]')
    await auditInput.waitFor()
    const auditFont = await auditInput.evaluate(el => getComputedStyle(el).fontSize)
    assert.equal(auditFont, '16px', `触屏匹配记录搜索框字号应为 16px，实际 ${auditFont}`)
  }
  finally {
    await touchContext.close()
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  const desktopSearchFont = await page.locator('#libSearchInput').evaluate(el => getComputedStyle(el).fontSize)
  assert.equal(desktopSearchFont, '13px', `桌面搜索框应保持 13px，实际 ${desktopSearchFont}`)
  process.stdout.write('窄屏筛选弹层、长标题 hero 自适应与触屏 16px 字号通过。\n')
}

async function verifyThemeFollowsGlobal(page, capture) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const snapshots = {}
  for (const mode of ['light', 'dark']) {
    await setLibraryTheme(page, mode)
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.lib-page')).colorScheme === expected, mode)
    await page.mouse.move(0, 0)
    await page.waitForTimeout(250)
    const home = await collectLibraryThemeSnapshot(page)
    snapshots[mode] = { home }
    assert.equal(home.page.colorScheme, mode, `${mode} 主题下普通影库应跟随全局 color-scheme`)
    assert.equal(home.heroHeight, 400, `${mode} 主题 hero 高度应保持 400px`)
    if (mode === 'light')
      assert.ok(home.page.backgroundLuminance > 0.8, `浅色普通影库页面背景应为浅色，实际亮度 ${home.page.backgroundLuminance}`)
    else
      assert.ok(home.page.backgroundLuminance < 0.06, `深色普通影库页面背景应为深色，实际亮度 ${home.page.backgroundLuminance}`)
    await capture?.(`theme-${mode}-home`)

    await page.locator('[data-action="hero-pick"]').nth(1).click()
    await page.getByRole('heading', { name: '环星纪', exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.lib-hero__bg').length === 1 && document.querySelectorAll('.lib-hero__ambient').length === 1)
    await capture?.(`theme-${mode}-hero-switch`)
    await page.locator('[data-action="hero-pick"]').first().click()
    await page.getByRole('heading', { name: '星际远航', exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.lib-hero__bg').length === 1)

    await openFilterEmptyState(page)
    snapshots[mode].empty = await collectLibraryThemeSnapshot(page)
    await capture?.(`theme-${mode}-filter-empty`)
    await clearFilterEmptyState(page)

    await page.locator('#rail-all .lib-pcard').first().click()
    await page.waitForURL(/#\/library\/film\//)
    await page.locator('[data-app-library-detail] .lib-dt-hero').waitFor()
    await page.waitForFunction(() => {
      const bg = document.querySelector('.lib-dt-hero__bg')
      return bg && getComputedStyle(bg).backgroundImage.includes('/mock-assets/')
    })
    await capture?.(`theme-${mode}-detail`)
    await page.goBack()
    await page.waitForURL(/#\/library$/)
    await page.locator('[data-app-lib-hero]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 7)

    await page.locator('[data-action="toggle-immersive"]').click()
    await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.lib-page')).colorScheme === expected, mode)
    await page.mouse.move(0, 0)
    await page.waitForTimeout(250)
    snapshots[mode].immersive = await collectLibraryThemeSnapshot(page)
    assert.equal(snapshots[mode].immersive.page.colorScheme, mode, `${mode} 主题下沉浸模式应跟随全局 color-scheme`)
    assert.equal(snapshots[mode].immersive.heroHeight, 461, `${mode} 主题下沉浸 hero 高度应保持 461px`)
    if (mode === 'light')
      assert.ok(snapshots[mode].immersive.page.backgroundLuminance > 0.8, `浅色沉浸模式页面背景应为浅色，实际亮度 ${snapshots[mode].immersive.page.backgroundLuminance}`)
    else
      assert.equal(snapshots[mode].immersive.page.background, 'rgb(11, 13, 20)', '深色主题下沉浸模式应保留深蓝黑背景')
    const cwTransition = await page.locator('#rail-cw .lib-cwcard').evaluate(el => getComputedStyle(el).transitionProperty)
    const fltTransition = await page.locator('.lib-filters .lib-flt-btn').first().evaluate(el => getComputedStyle(el).transitionProperty)
    assert.match(cwTransition, /background/, '沉浸模式继续观看卡应保留主题色过渡')
    assert.match(fltTransition, /background/, '沉浸模式筛选胶囊应保留主题色过渡')
    await capture?.(`theme-${mode}-immersive`)

    await page.locator('[data-action="lib-sort-menu"]').click()
    await page.locator('.lib-sortwrap .lib-flt-pop').waitFor()
    snapshots[mode].immersiveSort = await collectLibraryThemeSnapshot(page)
    await page.keyboard.press('Escape')
    await page.locator('.lib-sortwrap .lib-flt-pop').waitFor({ state: 'detached' })

    await page.locator('[data-action="lib-filter-menu"][data-menu="genre"]').click()
    await page.locator('.lib-filters .lib-flt-pop').waitFor()
    snapshots[mode].immersiveFilter = await collectLibraryThemeSnapshot(page)
    await page.keyboard.press('Escape')
    await page.locator('.lib-filters .lib-flt-pop').waitFor({ state: 'detached' })

    await page.locator('#rail-all .lib-pcard').first().click()
    await page.waitForURL(/#\/library\/film\//)
    await page.locator('[data-app-library-detail] .lib-dt-hero').waitFor()
    await page.waitForFunction(() => {
      const bg = document.querySelector('.lib-dt-hero__bg')
      return bg && getComputedStyle(bg).backgroundImage.includes('/mock-assets/')
    })
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.lib-page')).colorScheme === expected, mode)
    snapshots[mode].detailImmersive = await collectLibraryThemeSnapshot(page)
    await capture?.(`theme-${mode}-detail-immersive`)
    await page.goBack()
    await page.waitForURL(/#\/library$/)
    await page.locator('[data-app-lib-hero]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 7)
    await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
    await page.locator('[data-action="toggle-immersive"]').click()
    await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))

    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      const scroll = document.querySelector('.lib-page__scroll')
      if (scroll)
        scroll.scrollTop = 0
    })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(250)
    await capture?.(`theme-${mode}-narrow-home`)
    await openFilterEmptyState(page)
    await capture?.(`theme-${mode}-narrow-filter-empty`)
    await clearFilterEmptyState(page)
    await page.mouse.move(0, 0)
    await page.waitForTimeout(250)
    await page.locator('[data-action="toggle-immersive"]').click()
    await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.lib-page')).colorScheme === expected, mode)
    await page.mouse.move(0, 0)
    await page.waitForTimeout(250)
    snapshots[mode].narrowImmersive = await collectLibraryThemeSnapshot(page)
    await capture?.(`theme-${mode}-narrow-immersive`)
    await page.locator('[data-action="toggle-immersive"]').click()
    await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
    await page.setViewportSize({ width: 1440, height: 900 })
  }

  assert.notEqual(snapshots.light.home.page.background, snapshots.dark.home.page.background, '普通影库背景应随主题切换')
  assert.notEqual(snapshots.light.home.page.background, 'rgb(11, 13, 20)', '浅色主题普通影库不应锁死深色背景')
  assert.notEqual(snapshots.light.home.heroTitle.color, snapshots.dark.home.heroTitle.color, 'Hero 标题应随主题切换颜色')
  assert.notEqual(snapshots.light.home.heroTitle.color, 'rgb(255, 255, 255)', '浅色主题 Hero 标题不应恒为白色')
  assert.notEqual(snapshots.light.home.heroGhost.background, snapshots.dark.home.heroGhost.background, 'Hero 次按钮应随主题适配')
  assert.notEqual(snapshots.light.home.posterRate.color, snapshots.dark.home.posterRate.color, '评分徽章文字应随主题适配')
  assert.notEqual(snapshots.light.home.posterArt.backgroundImage, snapshots.dark.home.posterArt.backgroundImage, '竖版卡片占位底色应随主题适配')
  assert.notEqual(snapshots.light.home.cwCard.background, snapshots.dark.home.cwCard.background, '继续观看轨道卡片应随主题适配')
  assert.notEqual(snapshots.light.home.cwMeta.color, snapshots.dark.home.cwMeta.color, '继续观看轨道文字应随主题适配')
  assert.notEqual(snapshots.light.empty.emptyState.backgroundImage, snapshots.dark.empty.emptyState.backgroundImage, '筛选空态面板应随主题适配')
  assert.notEqual(snapshots.light.empty.emptyIcon.background, snapshots.dark.empty.emptyIcon.background, '筛选空态图标圆章应随主题适配')
  assert.notEqual(snapshots.light.empty.emptyChip.color, snapshots.dark.empty.emptyChip.color, '筛选空态条件胶囊应随主题适配')

  const lightImmersive = snapshots.light.immersive
  const darkImmersive = snapshots.dark.immersive
  assert.equal(lightImmersive.page.colorScheme, 'light', '全局浅色进入沉浸模式应保持 light scheme')
  assert.notEqual(lightImmersive.page.background, 'rgb(11, 13, 20)', '浅色沉浸模式不应锁死深蓝黑背景')
  assert.ok(lightImmersive.page.backgroundLuminance > 0.8, '浅色沉浸模式页面底应为浅色')
  assert.notEqual(lightImmersive.fltBtn.colorScheme, 'dark', '浅色沉浸筛选胶囊不应为深色 scheme')
  assert.ok(lightImmersive.fltBtn.backgroundLuminance > 0.5, `浅色沉浸筛选胶囊应为浅色玻璃底，实际亮度 ${lightImmersive.fltBtn.backgroundLuminance}`)
  assert.ok(lightImmersive.cwCard.backgroundLuminance > 0.5, `浅色沉浸继续观看卡应为浅色底，实际亮度 ${lightImmersive.cwCard.backgroundLuminance}`)
  assert.ok(lightImmersive.posterRate.backgroundLuminance > 0.5, `浅色沉浸评分徽章应为浅色玻璃底，实际亮度 ${lightImmersive.posterRate.backgroundLuminance}`)

  const themeColor = sample => ({ color: sample.color, background: sample.background, backgroundImage: sample.backgroundImage, colorScheme: sample.colorScheme })
  for (const key of ['page', 'search', 'searchInput', 'fltBtn', 'fltLabel', 'fltValue', 'sortBtn', 'heroTitle', 'heroGhost', 'heroCta', 'secTitle', 'secCount', 'railNav', 'posterArt', 'posterBadge', 'posterRate', 'cwCard', 'cwInfo', 'cwTitle', 'cwMeta', 'cwProg'])
    assert.deepEqual(themeColor(lightImmersive[key]), themeColor(snapshots.light.home[key]), `浅色沉浸 ${key} 应与浅色普通模式使用同一套浅色主题色`)
  assert.notEqual(lightImmersive.page.background, darkImmersive.page.background, '沉浸模式背景应随浅/深主题变化')
  assert.notEqual(lightImmersive.fltBtn.background, darkImmersive.fltBtn.background, '沉浸模式筛选胶囊应随浅/深主题变化')
  assert.notEqual(lightImmersive.cwCard.background, darkImmersive.cwCard.background, '沉浸模式继续观看卡应随浅/深主题变化')
  assert.notEqual(lightImmersive.cwTitle.color, darkImmersive.cwTitle.color, '沉浸模式卡片文字应随浅/深主题变化')
  assert.notEqual(lightImmersive.posterRate.color, darkImmersive.posterRate.color, '沉浸模式评分徽章文字应随浅/深主题变化')
  assert.notEqual(lightImmersive.heroTitle.color, darkImmersive.heroTitle.color, '沉浸模式 Hero 标题应随浅/深主题变化')
  assert.notEqual(lightImmersive.heroCta.background, darkImmersive.heroCta.background, '沉浸模式 Hero 主按钮应随浅/深主题变化')
  assert.notEqual(lightImmersive.toolbar.backgroundImage, darkImmersive.toolbar.backgroundImage, '沉浸模式工具栏应随浅/深主题变化')

  const lightPalette = ['fltBtn', 'fltValue', 'searchInput', 'secTitle', 'posterRate', 'posterBadge', 'cwTitle', 'heroTitle', 'heroGhost', 'railNav']
  for (const key of lightPalette) {
    assert.ok(lightImmersive[key], `浅色沉浸首页应采集到 ${key}`)
    assert.equal(lightImmersive[key].colorScheme, 'light', `浅色沉浸 ${key} 应为 light scheme`)
    assert.ok(lightImmersive[key].backgroundLuminance > 0.5, `浅色沉浸 ${key} 背景应为浅色，实际亮度 ${lightImmersive[key].backgroundLuminance}`)
    assert.ok(lightImmersive[key].contrast >= 4.5, `浅色沉浸 ${key} 对比应达 4.5，实际 ${lightImmersive[key].contrast}`)
  }
  assert.equal(lightImmersive.heroCta.colorScheme, 'light', '浅色沉浸主按钮应为 light scheme')
  assert.ok(lightImmersive.heroCta.contrast >= 4.4, `浅色沉浸主按钮对比应达 4.4，实际 ${lightImmersive.heroCta.contrast}`)
  assert.ok(lightImmersive.cwMeta.contrast >= 3.5, `浅色沉浸继续观看卡底部信息对比应达 3.5，实际 ${lightImmersive.cwMeta.contrast}`)
  assert.ok(lightImmersive.secCount.contrast >= 3.5, `浅色沉浸分区数量对比应达 3.5，实际 ${lightImmersive.secCount.contrast}`)
  assert.ok(lightImmersive.fltLabel.contrast >= 3, `浅色沉浸筛选标签对比应达 3，实际 ${lightImmersive.fltLabel.contrast}`)
  assert.ok(lightImmersive.search.backgroundLuminance > 0.5, '浅色沉浸搜索框应为浅色玻璃底')
  assert.ok(lightImmersive.gearBtn && lightImmersive.gearBtn.colorScheme === 'light', '浅色沉浸偏好齿轮应可见且为浅色 scheme')

  const darkImmersiveKeys = ['fltBtn', 'fltLabel', 'fltValue', 'sortBtn', 'gearBtn', 'search', 'searchInput', 'secTitle', 'secCount', 'railNav', 'posterRate', 'posterBadge', 'cwCard', 'cwInfo', 'cwTitle', 'cwMeta', 'cwProg', 'heroTitle', 'heroGhost', 'immersiveBtn', 'toolbar']
  for (const key of darkImmersiveKeys) {
    assert.ok(darkImmersive[key], `深色沉浸首页应采集到 ${key}`)
    assert.equal(darkImmersive[key].colorScheme, 'dark', `深色沉浸 ${key} 应为 dark scheme`)
    assert.ok(darkImmersive[key].backgroundLuminance < 0.06, `深色沉浸 ${key} 背景应保持深色，实际亮度 ${darkImmersive[key].backgroundLuminance}`)
  }
  assert.equal(darkImmersive.page.background, 'rgb(11, 13, 20)', '深色沉浸页面应保留深蓝黑背景')
  for (const key of ['fltBtn', 'fltValue', 'searchInput', 'secTitle', 'posterRate', 'posterBadge', 'cwTitle', 'heroTitle', 'heroGhost', 'heroCta', 'railNav'])
    assert.ok(darkImmersive[key].contrast >= 4.5, `深色沉浸 ${key} 对比应达 4.5，实际 ${darkImmersive[key].contrast}`)
  assert.ok(darkImmersive.cwMeta.contrast >= 4.5, `深色沉浸继续观看卡底部信息对比应达 4.5，实际 ${darkImmersive.cwMeta.contrast}`)

  for (const [name, snapKey] of [['排序菜单', 'immersiveSort'], ['筛选菜单', 'immersiveFilter']]) {
    const lightMenu = snapshots.light[snapKey]
    const darkMenu = snapshots.dark[snapKey]
    const popKey = name === '排序菜单' ? 'sortPop' : 'fltPop'
    const optionKey = name === '排序菜单' ? 'sortOption' : 'fltOption'
    for (const key of [popKey, optionKey]) {
      assert.ok(lightMenu[key], `浅色沉浸${name}应采集到 ${key}`)
      assert.equal(lightMenu[key].colorScheme, 'light', `浅色沉浸${name} ${key} 应为 light scheme`)
      assert.ok(lightMenu[key].backgroundLuminance > 0.5, `浅色沉浸${name} ${key} 背景应为浅色，实际亮度 ${lightMenu[key].backgroundLuminance}`)
      assert.ok(darkMenu[key].colorScheme === 'dark', `深色沉浸${name} ${key} 应为 dark scheme`)
      assert.ok(darkMenu[key].backgroundLuminance < 0.06, `深色沉浸${name} ${key} 背景应为深色，实际亮度 ${darkMenu[key].backgroundLuminance}`)
      assert.notEqual(lightMenu[key].background, darkMenu[key].background, `沉浸${name} ${key} 应随主题变化`)
    }
    assert.ok(lightMenu[popKey].contrast >= 4.5, `浅色沉浸${name}面板对比应达 4.5，实际 ${lightMenu[popKey].contrast}`)
    assert.ok(lightMenu[optionKey].contrast >= 3.5, `浅色沉浸${name}选项对比应达 3.5，实际 ${lightMenu[optionKey].contrast}`)
    assert.ok(darkMenu[popKey].contrast >= 4.5, `深色沉浸${name}面板对比应达 4.5，实际 ${darkMenu[popKey].contrast}`)
  }
  const lightDetail = snapshots.light.detailImmersive
  const darkDetail = snapshots.dark.detailImmersive
  assert.equal(lightDetail.page.colorScheme, 'light', '浅色全局沉浸详情应为 light scheme')
  assert.ok(lightDetail.page.backgroundLuminance > 0.8, `浅色沉浸详情页面背景应为浅色，实际亮度 ${lightDetail.page.backgroundLuminance}`)
  assert.notEqual(lightDetail.page.background, 'rgb(11, 13, 20)', '浅色沉浸详情不应锁死深蓝黑背景')
  for (const key of ['detailTitle', 'detailKicker', 'detailMeta', 'detailTag', 'detailPlot', 'detailPoster', 'detailFilesLink', 'verRow', 'verPlay', 'verMeta']) {
    if (!lightDetail[key])
      continue
    assert.equal(lightDetail[key].colorScheme, 'light', `浅色沉浸详情 ${key} 应为 light scheme`)
  }
  assert.ok(lightDetail.detailTitle.contrast >= 4.5, `浅色沉浸详情标题对比应达 4.5，实际 ${lightDetail.detailTitle.contrast}`)
  assert.ok(lightDetail.detailMeta.contrast >= 3.5, `浅色沉浸详情 meta 对比应达 3.5，实际 ${lightDetail.detailMeta.contrast}`)
  assert.notEqual(lightDetail.detailTitle.color, darkDetail.detailTitle.color, '沉浸详情标题应随主题变化')
  assert.notEqual(lightDetail.page.background, darkDetail.page.background, '沉浸详情背景应随主题变化')
  assert.equal(darkDetail.page.background, 'rgb(11, 13, 20)', '深色沉浸详情应保留深蓝黑背景')
  for (const key of ['page', 'detailPill', 'detailTitle', 'detailKicker', 'detailMeta', 'detailTag', 'detailPlot', 'detailPoster', 'detailFilesLink', 'verRow', 'verPlay', 'verMeta']) {
    if (!darkDetail[key])
      continue
    assert.equal(darkDetail[key].colorScheme, 'dark', `深色沉浸详情 ${key} 应为 dark scheme`)
    assert.ok(darkDetail[key].backgroundLuminance < 0.06, `深色沉浸详情 ${key} 背景应保持深色，实际亮度 ${darkDetail[key].backgroundLuminance}`)
  }
  assert.ok(darkDetail.detailTitle.contrast >= 4.5, `深色沉浸详情标题对比应达 4.5，实际 ${darkDetail.detailTitle.contrast}`)
  assert.ok(darkDetail.detailMeta.contrast >= 4.5, `深色沉浸详情 meta 对比应达 4.5，实际 ${darkDetail.detailMeta.contrast}`)
  for (const key of ['detailPlay', 'detailLocate']) {
    assert.ok(lightDetail[key], `浅色沉浸详情应采集到 ${key}`)
    assert.equal(lightDetail[key].colorScheme, 'light', `浅色沉浸详情 ${key} 应为 light scheme`)
    assert.equal(darkDetail[key].colorScheme, 'dark', `深色沉浸详情 ${key} 应为 dark scheme`)
    assert.notEqual(lightDetail[key].background, darkDetail[key].background, `沉浸详情 ${key} 应随主题变化`)
  }

  for (const mode of ['light', 'dark']) {
    const narrow = snapshots[mode].narrowImmersive
    assert.equal(narrow.page.colorScheme, mode, `${mode} 全局窄屏沉浸应为 ${mode} scheme`)
    assert.deepEqual(narrow.fltBtn, snapshots[mode].immersive.fltBtn, `${mode} 全局窄屏沉浸筛选胶囊应与桌面沉浸一致`)
    if (mode === 'light') {
      assert.ok(narrow.page.backgroundLuminance > 0.8, '浅色全局窄屏沉浸页面应为浅色')
      assert.ok(narrow.fltBtn.backgroundLuminance > 0.5, '浅色全局窄屏沉浸筛选胶囊应为浅色玻璃底')
      assert.ok(narrow.cwTitle.contrast >= 4.5, `浅色全局窄屏沉浸卡片标题对比应达 4.5，实际 ${narrow.cwTitle.contrast}`)
    }
    else {
      assert.equal(narrow.page.background, 'rgb(11, 13, 20)', '深色全局窄屏沉浸应保留深蓝黑背景')
      assert.ok(narrow.fltBtn.backgroundLuminance < 0.06, '深色全局窄屏沉浸筛选胶囊应为深色底')
      assert.ok(narrow.cwTitle.backgroundLuminance < 0.06, '深色全局窄屏沉浸继续观看卡应为深色底')
    }
  }

  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.lib-page')).colorScheme === 'dark')
  await page.waitForTimeout(300)
  await setImmersiveLibraryTheme(page, 'light')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.lib-page')).colorScheme === 'light')
  const switchedLight = await collectLibraryThemeSnapshot(page)
  assert.equal(switchedLight.page.colorScheme, 'light', '沉浸模式内切到浅色后 scheme 应更新')
  assert.ok(switchedLight.page.backgroundLuminance > 0.8, '沉浸模式内切到浅色后页面应为浅底')
  assert.notEqual(switchedLight.page.background, 'rgb(11, 13, 20)', '沉浸模式内切到浅色后不应残留深色背景')
  assert.ok(switchedLight.fltBtn.backgroundLuminance > 0.5, '沉浸模式内切到浅色后筛选胶囊应为浅底')
  assert.ok(switchedLight.cwCard.backgroundLuminance > 0.5, '沉浸模式内切到浅色后继续观看卡应为浅底')
  assert.ok(switchedLight.cwTitle.contrast >= 4.5, '沉浸模式内切到浅色后卡片标题应清晰')
  await setImmersiveLibraryTheme(page, 'dark')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.lib-page')).colorScheme === 'dark')
  const switchedDark = await collectLibraryThemeSnapshot(page)
  assert.equal(switchedDark.page.colorScheme, 'dark', '沉浸模式内切回深色后 scheme 应更新')
  assert.equal(switchedDark.page.background, 'rgb(11, 13, 20)', '沉浸模式内切回深色后应恢复深蓝黑背景')
  assert.ok(switchedDark.fltBtn.backgroundLuminance < 0.06, '沉浸模式内切回深色后筛选胶囊应为深底')
  assert.ok(switchedDark.cwCard.backgroundLuminance < 0.06, '沉浸模式内切回深色后继续观看卡应为深底')
  assert.ok(switchedDark.cwTitle.contrast >= 4.5, '沉浸模式内切回深色后卡片标题应清晰')
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))

  await setLibraryTheme(page, 'system')
  const resolvedSystem = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  await page.waitForFunction(expected => getComputedStyle(document.querySelector('.lib-page')).colorScheme === expected, resolvedSystem)
  const systemImmersive = await collectLibraryThemeSnapshot(page)
  assert.equal(systemImmersive.page.colorScheme, resolvedSystem, `system（${resolvedSystem}）沉浸模式应跟随解析后的主题`)
  assert.deepEqual(systemImmersive.page, snapshots[resolvedSystem].immersive.page, `system（${resolvedSystem}）沉浸页面应与对应主题一致`)
  assert.deepEqual(systemImmersive.fltBtn, snapshots[resolvedSystem].immersive.fltBtn, `system（${resolvedSystem}）沉浸筛选胶囊应与对应主题一致`)
  assert.deepEqual(systemImmersive.cwCard, snapshots[resolvedSystem].immersive.cwCard, `system（${resolvedSystem}）沉浸继续观看卡应与对应主题一致`)
  if (resolvedSystem === 'light') {
    assert.ok(systemImmersive.page.backgroundLuminance > 0.8, 'system 解析为浅色时沉浸应为浅底')
    assert.ok(systemImmersive.fltBtn.backgroundLuminance > 0.5, 'system 解析为浅色时沉浸筛选胶囊应为浅底')
  }
  else {
    assert.equal(systemImmersive.page.background, 'rgb(11, 13, 20)', 'system 解析为深色时沉浸应保留深蓝黑背景')
  }
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  process.stdout.write('影库普通与沉浸模式均跟随全局浅/深色主题，双主题四组合与沉浸内切换验证通过。\n')
}

async function verifyDetailAndLocate(page, origin, capture) {
  await page.locator('#rail-all .lib-pcard[data-film="douban:mock_multi_format"]').click()
  await page.waitForURL(/#\/library\/film\/douban:mock_multi_format(?:\?|$)/)
  const detail = page.locator('[data-app-library-detail][data-film="douban:mock_multi_format"]')
  await detail.waitFor()
  await detail.locator('.lib-dt-info h1').filter({ hasText: '多格式演示' }).waitFor()
  const pill = detail.locator('[data-app-library-toolbar] .lib-pill')
  assert.equal(await pill.locator('[data-action="back-home"]').getAttribute('aria-label'), '返回影库')
  assert.match(await pill.locator('[data-action="back-home"]').textContent() ?? '', /影库/)
  assert.equal(await pill.locator('.lib-pill__title').textContent(), '多格式演示')
  assert.equal(await activeNavText(page), '影库', '影片详情仍应高亮影库 tab')

  const info = detail.locator('.lib-dt-info')
  assert.equal(await info.locator('dl.lib-dt-credits').evaluate(el => getComputedStyle(el).display), 'block')
  assert.equal(await info.locator('h1').count(), 1)
  assert.equal(await info.locator('h1').textContent(), '多格式演示', '标题只留片名')
  assert.equal(await info.locator('.lib-dt-kicker').textContent().then(text => text?.includes('2024') ?? false), false, '年份不应重复出现在标题区')
  const meta = info.locator('.lib-dt-meta')
  const metaText = await meta.textContent() ?? ''
  assert.equal((metaText.match(/2024/g) ?? []).length, 1, '年份只在 meta 出现一次')
  assert.match(metaText, /8\.5 分 · /, '评分应写成分数加来源')
  assert.equal((await info.textContent() ?? '').includes('★'), false, '详情不应显示星标')
  assert.ok(await info.locator('.lib-dt-plot').textContent().then(text => (text ?? '').length > 0))
  assert.equal(await detail.locator('.lib-dt-hero__bg').evaluate(el => getComputedStyle(el).backgroundImage).then(value => value.includes('/mock-assets/')), true, '详情背景墙应加载影片背景')
  const maskValues = await detail.evaluate((root) => {
    const bg = root.querySelector('.lib-dt-hero__bg')
    const shade = root.querySelector('.lib-dt-hero__shade')
    const pick = el => el ? (getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage) : ''
    return { bg: pick(bg), shade: pick(shade) }
  })
  assert.match(maskValues.bg, /linear-gradient/, '详情背景墙应使用长遮罩渐隐')
  assert.match(maskValues.shade, /linear-gradient/, '详情遮罩层应共用长遮罩渐隐')
  assert.ok(await detail.locator('.lib-dt-hero').evaluate(el => el.getBoundingClientRect().height >= 600), '详情 hero 应有足够高度')
  assert.equal(await detail.locator('.lib-cinema, [data-app-library-cinema]').count(), 0, '详情不再包含影厅')

  const files = detail.locator('.lib-dt-files')
  const filesHead = files.locator('.lib-dt-files-head')
  assert.match(await filesHead.textContent() ?? '', /文件与版本/)
  assert.equal(await filesHead.locator('.lib-sec-cnt').textContent(), '3')
  assert.equal(await filesHead.locator('.lib-dt-files-link').getAttribute('data-action'), 'open-in-drive')
  const filesHeadMetrics = await filesHead.evaluate((el) => {
    const title = el.querySelector('h2')
    const count = el.querySelector('.lib-sec-cnt')
    const link = el.querySelector('.lib-dt-files-link')
    return {
      fontSize: getComputedStyle(title).fontSize,
      fontWeight: getComputedStyle(title).fontWeight,
      countHeight: count?.getBoundingClientRect().height,
      linkHeight: link?.getBoundingClientRect().height,
      linkRadius: link ? getComputedStyle(link).borderRadius : '',
    }
  })
  assert.equal(filesHeadMetrics.fontSize, '18px')
  assert.equal(filesHeadMetrics.fontWeight, '650')
  assert.equal(Math.round(filesHeadMetrics.countHeight), 22)
  assert.equal(Math.round(filesHeadMetrics.linkHeight), 30)
  assert.equal(filesHeadMetrics.linkRadius, '999px')
  const relatedRail = detail.locator('[data-rail-sec="related"]')
  if (await relatedRail.count()) {
    assert.equal(await relatedRail.locator('.lib-sec-sub').count(), 0, '相关影片不应带旧副标题')
    assert.equal(await relatedRail.locator('.lib-pcard__rate').count() > 0, true, '相关影片海报应保留评分章')
  }
  const rows = files.locator('.ver-row')
  assert.equal(await rows.count(), 3, '多格式演示应聚合 3 个版本')
  assert.equal(await files.locator('[data-default-version]').count(), 1, '默认版本只标记一个')
  const defaultRow = files.locator('.ver-row').filter({ has: page.locator('[data-default-version]') })
  assert.match(await defaultRow.textContent() ?? '', /webm/i, '最大尺寸的 WEBM 为默认版本')
  assert.equal(await rows.first().evaluate((el) => {
    const style = getComputedStyle(el)
    return { bottom: style.borderBottomWidth, top: style.borderTopWidth, radius: getComputedStyle(el.querySelector('.ver-play')).borderRadius, width: el.querySelector('.ver-play').getBoundingClientRect().width }
  }).then(({ bottom, top, radius, width }) => bottom === '1px' && top === '1px' && radius === '999px' && Math.round(width) === 36), true, '版本行应为发丝线无边框 + 36px 圆形播放钮')
  for (const row of await rows.all()) {
    assert.equal(await row.locator('[data-action="play-file"]').count(), 1)
    assert.equal(await row.locator('[data-action="locate"]').count(), 1)
    assert.equal(await row.locator('[data-action="manage-file"]').count(), 1)
    assert.equal(await row.locator('[data-action="open-in-drive"]').count(), 0)
  }
  assert.equal(await rows.first().locator('[data-action="play-file"]').getAttribute('title'), '播放 多格式演示.webm')
  assert.doesNotMatch(await files.textContent() ?? '', /所在目录|网盘标签/)
  assert.equal(await rows.last().evaluate(el => getComputedStyle(el).borderBottomWidth), '0px')
  assert.equal(await files.locator('.ml-group').count(), 0)

  await page.mouse.move(8, 8)
  await page.waitForFunction(() => {
    const actions = document.querySelector('.ver-row .ver-actions')
    return actions && getComputedStyle(actions).opacity === '0'
  })
  await rows.first().hover()
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.ver-row .ver-actions')).opacity) > 0.95, undefined, { timeout: 3_000 })
  await capture?.('library-detail-version-hover')
  await capture?.('library-detail')

  await rows.first().locator('[data-action="manage-file"]').click()
  await page.getByRole('menuitem').first().waitFor()
  const menuLabels = await page.getByRole('menuitem').allTextContents()
  for (const label of ['播放此版本', '定位到网盘', '在网盘打开', '文件信息', '重命名', '打标签', '收藏', '移动到', '删除'])
    assert.ok(menuLabels.some(text => text.includes(label)), `管理菜单应包含 ${label}`)
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'hidden' })

  const detailUrl = page.url()
  await rows.first().locator('[data-action="play-file"]').click()
  await page.waitForURL(/#\/video\//)
  await page.locator('video').first().waitFor({ timeout: 15_000 })
  assert.equal(await page.locator('[data-app-library-cinema]').count(), 0)
  await page.goBack()
  await detail.waitFor()
  assert.equal(page.url(), detailUrl)

  await rows.first().hover()
  await rows.first().locator('[data-action="locate"]').click()
  await page.waitForURL(/#\/drive\/103\?/)
  assert.match(page.url(), /locate=212/, '定位应带上当前 WEBM 版本的文件 id')
  assert.match(page.url(), /from=library/, '定位链接应标记来自影库')
  assert.match(page.url(), /return=(?:\/|%2F)library(?:\/|%2F)film(?:\/|%2F)douban(?::|%3A)mock_multi_format/)
  assert.equal(await page.locator('.app-library-immersive').count(), 0)
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true)
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /多格式演示\.webm/)
  const returnBar = page.locator('[data-app-drive-active="true"] [data-app-drive-library-return]')
  assert.match(await returnBar.textContent() ?? '', /已从影库定位：多格式演示\.webm/)
  await capture?.('library-drive-located')
  await returnBar.locator('[data-action="back-to-library"]').click()
  await detail.waitFor()
  assert.equal(page.url(), detailUrl, '从网盘返回应回到原影片详情')

  await detail.locator('.lib-dt-actions [data-action="detail-play"]').click()
  await page.waitForURL(/#\/video\//)
  await page.locator('video').first().waitFor({ timeout: 15_000 })
  assert.equal(await page.locator('[data-app-library-cinema]').count(), 0)
  await page.goBack()
  await detail.waitFor()

  await detail.locator('.lib-dt-actions [data-action="locate"]').click()
  await page.waitForURL(/#\/drive\/103\?/)
  assert.match(page.url(), /locate=212/, '详情定位应指向默认 WEBM 版本')
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /多格式演示\.webm/)
  await page.locator('[data-app-drive-active="true"] [data-action="back-to-library"]').click()
  await detail.waitFor()
  assert.equal(page.url(), detailUrl)

  await detail.locator('[data-app-library-toolbar] [data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => Boolean(document.querySelector('.app-library-immersive')))
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false)
  assert.equal(await page.locator('[data-app-library-toolbar]').evaluate(el => getComputedStyle(el).position), 'absolute')
  await capture?.('library-detail-immersive')
  await detail.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await page.locator('.app-library-immersive').count(), 1, '沉浸详情返回应落到沉浸首页')
  assert.equal(await page.locator('[data-app-sider]').isVisible(), false)
  await page.locator('[data-action="toggle-immersive"]').click()
  await page.waitForFunction(() => !document.querySelector('.app-library-immersive'))
  assert.equal(await page.locator('[data-app-sider]').isVisible(), true)

  await page.locator('[data-action="hero-detail"]').click()
  await page.waitForURL(/#\/library\/film\/douban:mock_interstellar(?:\?|$)/)
  const single = page.locator('[data-app-library-detail][data-film="douban:mock_interstellar"]')
  await single.waitFor()
  await single.locator('.lib-dt-info h1').filter({ hasText: '星际远航' }).waitFor()
  assert.match(await single.locator('.lib-dt-rate').textContent() ?? '', /^9\.1 分 · /)
  assert.equal(await single.locator('.ver-row').count(), 1)
  assert.doesNotMatch(await single.locator('.lib-dt-files').textContent() ?? '', /所在目录|网盘标签/)
  assert.equal(await single.locator('.ver-row').evaluate(el => getComputedStyle(el).borderBottomWidth), '0px')
  assert.equal(await single.locator('[data-default-version]').count(), 0, '单版本不额外标记默认')
  assert.equal((await single.locator('.lib-dt-info').textContent() ?? '').includes('★'), false)
  await capture?.('library-detail-single')
  await single.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-lib-hero]').waitFor()
  process.stdout.write('v4 详情、版本列表、管理菜单、播放/定位往返与沉浸详情通过。\n')
}

async function verifyRecordsAndRetry(page, capture) {
  await openScanPanel(page)
  const panel = page.locator('[data-media-library-panel]')
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  const issue = panel.locator('[data-ml-issue-strip]')
  await issue.waitFor()
  await issue.click()
  await panel.locator('[data-ml-queue="issues"]').click()
  await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  assert.equal(await panel.locator('[data-ml-audit-tabs]').count(), 0)
  await panel.getByRole('heading', { name: /人工处理/ }).waitFor()
  await panel.getByRole('heading', { name: /自动重试/ }).waitFor()
  assert.equal(await panel.locator('nav[aria-label="匹配记录分页"]').count(), 0)
  assert.equal(await panel.locator('[data-ml-queue="issues"]').getAttribute('aria-pressed'), 'true')
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 2, undefined, { timeout: 15_000 })
  const correct = panel.locator('[data-ml-correct="264"]')
  await correct.click()
  await panel.locator('[data-ml-editor]').waitFor()
  assert.equal(await panel.locator('[data-ml-audit-row]:visible').count(), 0)
  assert.equal(await panel.getByText('家庭录像 2024.mp4', { exact: true }).filter({ visible: true }).count(), 1)
  await panel.locator('[data-ml-back-btn]').click()
  await correct.waitFor()
  assert.equal(await correct.evaluate(el => el === document.activeElement), true)
  await panel.locator('[data-ml-queue="all"]').click()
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
  assert.match(await panel.locator('[data-ml-audit-row]').first().textContent() ?? '', /雪夜列车/)
  assert.equal(await panel.locator('[data-ml-retry-row], [data-ml-retry-failed]').count(), 0)
  assert.match(await panel.locator('[data-ml-audit-row]').textContent(), /预计[\s\S]*失败原因/)
  /** 在模拟库中将该条记录切换到自动重试耗尽的状态，再覆盖手动重试。 */
  const auditUrl = page.url()
  await page.goto(new URL('/bench.html', auditUrl).href)
  await page.evaluate(() => window.__guiBench.exhaustMockRetry())
  await page.goto(auditUrl)
  await panel.locator('[data-ml-retry-row]').click()
  await waitForToast(page, '已重新加入匹配队列')
  await page.waitForFunction(() => {
    const matched = document.querySelector('[data-ml-audit-count="matched"]')?.textContent?.trim()
    const failed = document.querySelector('[data-ml-audit-count="failed"]')?.textContent?.trim()
    return matched === '10' && failed === '0'
  }, undefined, { timeout: 15_000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-ml-audit-row]').length === 0, undefined, { timeout: 10_000 })
  assert.match(await panel.locator('[data-ml-audit-empty]').textContent() ?? '', /暂无失败记录/)
  await panel.locator('[data-ml-close-btn]').click()
  await panel.waitFor({ state: 'hidden' })

  await page.waitForFunction(() => document.querySelectorAll('#rail-all .lib-pcard').length === 8, undefined, { timeout: 15_000 })
  assert.equal(await libraryBadgeText(page), '1 项待处理', '失败重试成功后侧栏只应剩 1 项未匹配')
  await page.locator('.lib-detail-more > .lib-match-dot').waitFor()
  assert.equal(await page.locator('.lib-detail-more > .lib-icon-btn').getAttribute('aria-description'), '有 1 部未匹配')

  await openScanPanel(page)
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await panel.getByRole('heading', { name: '1 个视频需要确认', exact: true }).waitFor()
  const readySummary = await panel.locator('[data-ml-ready-summary]').textContent() ?? ''
  assert.match(readySummary, /共 11 个视频/)
  assert.equal(/失败|待处理|未匹配/.test(readySummary), false, '就绪摘要不再重复待处理数量')
  assert.equal(await panel.locator('[data-ml-issue-strip]').textContent(), '需要确认1')
  await panel.locator('[data-ml-sync-now-btn]').waitFor()
  await panel.locator('[data-ml-close-btn]').waitFor()
  await capture?.('library-ready-panel')
  await panel.locator('[data-ml-issue-strip]').click()
  await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  await panel.locator('[data-ml-queue="all"]').click()
  await panel.locator('[data-ml-audit-tabs] input[value="unmatched"]').click()
  const unmatchedRow = panel.locator('[data-ml-audit-row="264"]')
  await unmatchedRow.waitFor()
  assert.match(await unmatchedRow.textContent() ?? '', /家庭录像 2024/)
  assert.equal(await unmatchedRow.getAttribute('data-ml-audit-action'), 'locate')
  await unmatchedRow.click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForURL(/#\/drive\/107\?/)
  assert.match(page.url(), /locate=264/)
  assert.match(page.url(), /from=library/)
  assert.match(page.url(), /return=(?:\/|%2F)library/)
  await page.locator('[data-app-drive-active="true"] [data-located]').waitFor()
  assert.match(await page.locator('[data-app-drive-active="true"] [data-located]').textContent() ?? '', /家庭录像 2024\.mp4/)
  const returnBar = page.locator('[data-app-drive-active="true"] [data-app-drive-library-return]')
  assert.match(await returnBar.textContent() ?? '', /已从影库定位：家庭录像 2024\.mp4/)
  await capture?.('library-unmatched-located')
  await returnBar.locator('[data-action="back-to-library"]').click()
  await page.waitForURL(/#\/library\?/)
  await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  assert.equal(await panel.locator('[data-ml-audit-tabs] input[value="unmatched"]').isChecked(), true)
  await panel.getByRole('button', { name: '关闭面板' }).click()
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await activeNavText(page), '影库')
  process.stdout.write('v4 扫描面板待处理条、匹配记录搜索/重试与未匹配定位通过。\n')
}

async function verifyPanelOverlayAndOutsideClick(page, capture) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const panel = page.locator('[data-media-library-panel]')
  const measurePage = selector => page.evaluate((target) => {
    const pageElement = document.querySelector(target)
    const main = document.querySelector('main')
    const rect = pageElement.getBoundingClientRect()
    return {
      paddingRight: main ? getComputedStyle(main).paddingRight : '',
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
    }
  }, selector)

  await page.locator('[data-app-library-home]').waitFor()
  const homeBefore = await measurePage('[data-app-library-home]')
  await openScanPanel(page)
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  assert.equal(await panel.getAttribute('role'), 'region', '宽屏面板应为非模态区域')
  const homeDuring = await measurePage('[data-app-library-home]')
  assert.deepEqual(homeDuring, homeBefore, '宽屏打开扫描面板不应让影库首页让位')
  const legacySources = panel.locator('[data-ml-sources-btn]')
  await legacySources.click()
  const preferences = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await preferences.getByRole('region', { name: '在线来源', exact: true }).waitFor()
  await preferences.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await preferences.waitFor({ state: 'hidden' })
  assert.equal(await legacySources.evaluate(button => button === document.activeElement), true)
  await capture?.('library-wide-home-panel')
  await page.evaluate(() => {
    const target = document.querySelector('[data-app-lib-hero] .lib-hero__syn')
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-action="hero-detail"]').click()
  await page.waitForURL(/#\/library\/film\//)
  await page.locator('[data-app-library-detail]').waitFor()
  const detailBefore = await measurePage('[data-app-library-detail]')
  await openScanPanel(page)
  await panel.waitFor()
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  const detailDuring = await measurePage('[data-app-library-detail]')
  assert.deepEqual(detailDuring, detailBefore, '宽屏打开扫描面板不应让影库详情让位')
  await capture?.('library-wide-detail-panel')
  await page.evaluate(() => {
    const target = document.querySelector('[data-app-library-detail] .lib-dt-info h1')
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-action="back-home"]').click()
  await page.waitForURL(/#\/library$/)
  await page.locator('[data-app-library-home]').waitFor()
  process.stdout.write('宽屏影库首页与详情不让位、点击面板外关闭通过。\n')
}

async function verifyMobilePreferencesScope(page, capture) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '打开菜单', exact: true }).click()
  const menu = page.getByRole('dialog', { name: '导航菜单', exact: true })
  await menu.waitFor()
  await menu.locator('[data-ui-mobile-sider] button[aria-label="偏好设置"]').click()
  const settings = page.locator('dialog[open]').filter({ has: page.locator('[data-pref-library]') })
  await settings.waitFor()
  const prefsRoot = settings.locator('[data-pref-page="library"] [data-pref-library]')
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '整个网盘')
  await prefsRoot.locator('[data-action="pref-scope-open"]').click()
  const scopePage = settings.locator('[data-pref-library-scope]')
  await scopePage.waitFor()
  assert.equal(await scopePage.locator('[data-action="pref-scope-back"]').count(), 0, '窄屏子页不显示页内返回')
  await settings.getByRole('button', { name: '返回影库', exact: true }).waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('[data-pref-page="library/scope"]'))

  await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').click()
  const checkbox = scopePage.locator('[data-ml-folder-checkbox="100"]')
  await checkbox.waitFor()
  await checkbox.click()
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await waitForToast(page, '扫描范围已保存')
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录')
  await page.waitForFunction(() => document.activeElement?.matches('[data-action="pref-scope-open"]'))
  await capture?.('library-mobile-prefs-scope-saved')

  await prefsRoot.locator('[data-action="pref-scope-open"]').click()
  await scopePage.waitFor()
  await scopePage.locator('[data-pref-scope-mode] input[value="all"]').click()
  await settings.getByRole('button', { name: '返回影库', exact: true }).click()
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录', '窄屏顶部返回不应保存草稿')
  await page.waitForFunction(() => document.activeElement?.matches('[data-action="pref-scope-open"]'))
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 900 })
  process.stdout.write('窄屏偏好设置扫描范围保存回焦与顶部返回取消通过。\n')
}

async function verifyPreferencesAndLifecycle(page, capture) {
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  const nav = settings.getByRole('navigation', { name: '偏好设置分类' })
  await openSiderPreferences(page)
  assert.equal(await nav.getByRole('button', { name: '影库', exact: true }).getAttribute('aria-current'), 'page', '侧栏设置应直达影库分类')
  const prefsRoot = settings.locator('[data-pref-library]')
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录')
  assert.match(await prefsRoot.locator('[data-action="pref-goto-sources"]').textContent() ?? '', /9 个在线来源/)
  assert.match(await prefsRoot.locator('[data-pref-library-pending]').textContent() ?? '', /当前有 1 项待处理/, '偏好设置只给待处理路径，不重复列表')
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

  const scopeSummary = prefsRoot.locator('[data-pref-library-scope-summary]')
  const openScopeSubpage = async () => {
    await prefsRoot.locator('[data-action="pref-scope-open"]').click()
    const scopePage = settings.locator('[data-pref-library-scope]')
    await scopePage.waitFor()
    return scopePage
  }
  const selectMovieFolder = async (scopePage) => {
    await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').click()
    const checkbox = scopePage.locator('[data-ml-folder-checkbox="100"]')
    await checkbox.waitFor()
    await checkbox.click()
    assert.equal(await scopePage.locator('[data-ml-selected-count]').textContent(), '已选 1 个目录')
  }
  const waitScanSettled = () => page.waitForFunction(
    () => Boolean(document.querySelector('[data-app-lib-hero]')) && !document.querySelector('.lib-match-ring'),
    undefined,
    { timeout: HOME_READY_TIMEOUT },
  )

  let scopePage = await openScopeSubpage()
  assert.equal(await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').isChecked(), true)
  await scopePage.locator('[data-pref-scope-mode] input[value="all"]').click()
  await capture?.('library-prefs-scope')
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await waitForToast(page, '扫描范围已保存')
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '整个网盘')
  await page.waitForFunction(() => document.activeElement?.matches('[data-action="pref-scope-open"]'))
  await page.waitForTimeout(250)
  await waitScanSettled()

  scopePage = await openScopeSubpage()
  await selectMovieFolder(scopePage)
  await scopePage.locator('[data-action="pref-scope-cancel"]').click()
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '整个网盘', '取消扫描范围修改不应保存草稿')

  scopePage = await openScopeSubpage()
  await selectMovieFolder(scopePage)
  await page.evaluate(() => {
    const scopePrefix = '115Master_media_library_scope_'
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (String(key).startsWith(scopePrefix)) {
        Storage.prototype.setItem = original
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      }
      return original.call(this, key, value)
    }
  })
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await scopePage.locator('[data-pref-scope-error]').waitFor()
  assert.equal(await scopePage.locator('[data-pref-scope-error]').textContent(), '保存扫描范围失败，请检查浏览器存储空间后重试', '范围写入失败应留在子页并明确提示')
  assert.equal(await settings.getByRole('heading', { name: '扫描范围', exact: true }).count(), 1)
  assert.equal(await scopePage.locator('[data-pref-scope-mode] input[value="folders"]').isChecked(), true, '写入失败应保留范围选择')
  assert.equal(await scopePage.locator('[data-ml-folder-checkbox="100"]').isChecked(), true, '写入失败应保留目录选择')
  assert.match(await scopePage.locator('[data-action="pref-scope-save"]').textContent() ?? '', /重试保存/)
  assert.equal(await page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('115Master_media_library_scope_'))
    return key ? JSON.parse(localStorage.getItem(key) ?? 'null')?.mode : null
  }), 'all', '写入失败不应覆盖原扫描范围')
  await scopePage.locator('[data-action="pref-scope-save"]').click()
  await waitForToast(page, '扫描范围已保存')
  await prefsRoot.waitFor()
  assert.equal(await scopeSummary.textContent(), '已选 1 个目录')
  await page.waitForFunction(() => document.activeElement?.matches('[data-action="pref-scope-open"]'))
  assert.equal(await page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('115Master_media_library_scope_'))
    return key ? JSON.parse(localStorage.getItem(key) ?? 'null')?.folders?.[0]?.cid : null
  }), '100', '重试保存后应持久化新范围')
  await page.waitForTimeout(250)
  await waitScanSettled()

  await prefsRoot.locator('[data-action="replay-onboarding"]').click()
  await settings.waitFor({ state: 'hidden' })
  const preview = page.locator('[data-app-library-onboarding][data-preview="true"]')
  await preview.waitFor()
  const previewNote = page.locator('[data-app-lib-preview-note]')
  await previewNote.waitFor()
  assert.match(await previewNote.textContent() ?? '', /正在预览开启引导 · 不会改动影库状态/)
  assert.equal(await page.locator('[data-app-library-toolbar] #libSearchInput').count(), 0, '预览态不应显示搜索框')
  assert.equal(await preview.locator('[data-action="onb-enable"]').count(), 0)
  assert.equal(await preview.locator('[data-app-lib-onb-scope-choice]').count(), 0, '预览态不应操作扫描范围')
  assert.equal(await preview.locator('[data-ml-folder-picker]').count(), 0, '预览态不应加载目录选择器')
  assert.equal(await preview.locator('[data-app-lib-onb-scope-summary]').textContent(), '当前范围：已选 1 个目录')
  const previewReturn = preview.locator('[data-action="preview-return"]')
  assert.match(await previewReturn.textContent() ?? '', /返回影库/)
  await capture?.('library-onboarding-preview')
  await previewReturn.click()
  await preview.waitFor({ state: 'detached' })
  await page.locator('[data-app-lib-hero]').waitFor()
  assert.equal(await libraryBadgeText(page), '1 项待处理', '重新查看开启引导不应改动影库或待处理状态')
  assert.equal(await page.locator('#rail-all .lib-pcard').count(), 8)

  await openSiderPreferences(page)
  await prefsRoot.locator('[data-action="pref-goto-sources"]').click()
  const movie = settings.locator('[data-pref-link="library/sources/movie"]')
  await movie.waitFor()
  assert.match(await movie.textContent(), /豆瓣/)
  await capture?.('library-prefs-sources')
  await movie.click()
  const moviePanel = settings.getByRole('region', { name: '电影来源顺序', exact: true })
  const justWatch = moviePanel.getByRole('switch', { name: '启用 JustWatch' })
  await justWatch.click()
  assert.equal(await justWatch.isChecked(), false)
  await settings.getByRole('button', { name: '返回影片来源', exact: true }).click()
  await settings.locator('[data-pref-link="library/sources/tv_episode"]').click()
  assert.equal(await settings.getByRole('switch', { name: '启用 JustWatch' }).isChecked(), true)
  await settings.getByRole('button', { name: '返回影片来源', exact: true }).click()
  await movie.click()
  await justWatch.click()
  await settings.getByRole('button', { name: '返回影片来源', exact: true }).click()
  await settings.getByRole('button', { name: '返回影库', exact: true }).click()
  await prefsRoot.waitFor()
  await prefsRoot.locator('[data-action="open-library-disable-modal"]').click()
  const disableDialog = page.getByRole('dialog', { name: '关闭影库？', exact: true })
  await disableDialog.waitFor()
  const disableBody = await disableDialog.locator('[data-pref-confirm-body="disable"]').textContent() ?? ''
  for (const part of ['保留', '已匹配的影片与海报', '扫描范围', '停止'])
    assert.match(disableBody, new RegExp(part))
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
  await page.waitForURL(/#\/drive\/?$/)
  assert.equal(await page.locator('[data-app-library-onboarding]').count(), 0, '关闭影库后不应把用户留在首次开启引导页')
  await libraryNav(page).getByRole('link', { name: '影库', exact: true }).click()
  await page.waitForURL(/#\/library$/)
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
  await panel.locator('[data-ml-view="ready"], [data-ml-view="retrying"]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await panel.locator('[data-ml-prefs-link]').first().click()
  await settings.waitFor()
  await prefsRoot.waitFor()
  assert.equal(await prefsRoot.locator('[data-pref-library-scope-summary]').textContent(), '已选 1 个目录')

  await prefsRoot.locator('[data-action="open-library-clear-modal"]').click()
  const clearDialog = page.getByRole('dialog', { name: '清空影库数据？', exact: true })
  await clearDialog.waitFor()
  const clearBody = await clearDialog.locator('[data-pref-confirm-body="clear"]').textContent() ?? ''
  for (const part of ['匹配记录 11 条', '扫描范围设置为默认', '不受影响', '115 网盘里的视频与字幕文件'])
    assert.match(clearBody, new RegExp(part))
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
  process.stdout.write('影库偏好、扫描范围保存取消、引导预览、来源结构与关闭/清空生命周期通过。\n')
}

export async function verifyLibraryReturnPosition(page) {
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 1100, height: 670 })
  const home = page.locator('[data-app-library-home]')
  const scroll = home.locator('[data-app-library-scroll]')
  const target = home.locator('#rail-top [data-action="open-film"]').last()
  await target.waitFor()
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    for (const rail of el.querySelectorAll('[data-rail-id]'))
      rail.scrollLeft = rail.scrollWidth
    el.addEventListener('click', () => {
      window.libraryPositionBefore = [
        el.scrollTop,
        ...[...el.querySelectorAll('[data-rail-id]')].map(rail => rail.scrollLeft),
      ]
    }, { capture: true, once: true })
  })
  await target.click()
  await page.locator('[data-app-library-detail] #rail-related').waitFor()
  await page.evaluate(() => {
    window.libraryReturnFrames = new Promise((resolve) => {
      const frames = []
      const deadline = performance.now() + 3000
      function sample() {
        const el = document.querySelector('[data-app-library-home] [data-app-library-scroll]')
        if (el && getComputedStyle(el).visibility === 'visible') {
          frames.push([
            el.scrollTop,
            ...[...el.querySelectorAll('[data-rail-id]')].map(rail => rail.scrollLeft),
          ])
        }
        if (frames.length === 8 || performance.now() >= deadline)
          resolve(frames)
        else
          requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
  })
  await page.goBack()
  await home.waitFor()
  const { before, frames } = await page.evaluate(async () => ({
    before: window.libraryPositionBefore,
    frames: await window.libraryReturnFrames,
  }))
  assert.ok(before[0] > 0 && before.filter(value => value > 0).length >= 3, '需要实测已经滚离起点的首页')
  assert.equal(frames.length, 8)
  for (const [index, frame] of frames.entries())
    assert.deepEqual(frame, before, `返回首页第 ${index + 1} 帧应保留纵向位置和横排位置`)
  process.stdout.write(`影库首页返回的八帧均保留位置 ${JSON.stringify(before)}。\n`)
  await page.setViewportSize(viewport)
}

export async function verifyLibraryMatching(page, origin, capture) {
  await verifyOnboardingAndScan(page, origin, capture)
  await verifyRecordsAndRetry(page, capture)

  await page.setViewportSize({ width: 390, height: 844 })
  await openScanPanel(page)
  const panel = page.locator('[data-media-library-panel]')
  await panel.getByRole('button', { name: /需要确认/ }).click()
  const original = panel.locator('[data-ml-audit-row="264"]')
  await original.waitFor()
  await panel.locator('[data-ml-correct="264"]').press('Enter')
  const editor = panel.locator('[data-ml-editor]')
  await editor.getByRole('textbox', { name: '匹配片名' }).fill('星际')
  await editor.getByRole('textbox', { name: '匹配年份' }).fill('')
  await capture?.('library-match-editor')
  await editor.getByRole('button', { name: '从影库选片' }).click()
  await editor.getByRole('radio', { name: /星际远航/ }).check()
  await capture?.('library-match-candidate')
  await editor.getByRole('button', { name: '保存匹配' }).click()
  await editor.waitFor({ state: 'hidden' })
  await original.waitFor({ state: 'hidden' })
  await panel.locator('[data-ml-queue="all"]').click()
  await panel.locator('[data-ml-audit-search]').fill('家庭录像')
  const corrected = original.filter({ hasText: '星际远航' })
  await corrected.waitFor()
  await page.waitForURL(url => url.hash.includes('panelQ='))
  await page.reload()
  await corrected.waitFor()
  assert.match(await corrected.textContent() ?? '', /已匹配/)
  assert.match(await corrected.textContent() ?? '', /家庭录像 2024\.mp4/)
  process.stdout.write('手机更正匹配后，原文件移出待处理，刷新后仍能按文件名找到所选影片。\n')
}

export async function verifyLibrary(page, _context, origin, capture) {
  await verifyOnboardingAndScan(page, origin, capture)
  // 扫描中的片架按匹配完成顺序保持位置。新访问才按最终评分排序。
  await page.reload()
  await verifyHomeContent(page, origin, capture)
  await verifyResponsivePolish(page, origin, capture)
  await verifyThemeFollowsGlobal(page, capture)
  await verifyDetailAndLocate(page, origin, capture)
  await verifyLibraryReturnPosition(page)
  await verifyRecordsAndRetry(page, capture)
  await verifyPanelOverlayAndOutsideClick(page, capture)
  await verifyPreferencesAndLifecycle(page, capture)
  await verifyMobilePreferencesScope(page, capture)
}

export async function scanVideoFolder(page, url) {
  await page.goto(url)
  const onboarding = page.locator('[data-app-library-onboarding]')
  await onboarding.locator('[data-app-lib-onb-scope-choice] input[value="folders"]').click()
  await onboarding.locator('[data-ml-folder-checkbox="100"]').click()
  await onboarding.locator('[data-action="onb-enable"]').click()
  await page.locator('[data-app-library-onboarding]').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-media-library-panel]:visible').count(), 0)
  await page.locator('[data-app-lib-hero]').waitFor({ timeout: HOME_READY_TIMEOUT })
  await page.locator('.lib-match-ring').waitFor({ state: 'detached', timeout: HOME_READY_TIMEOUT })
  await page.locator('#rail-all .lib-pcard[data-film="douban:mock_multi_format"]').waitFor()
}

async function verifyVersionActions(page) {
  await page.locator('#rail-all .lib-pcard[data-film="douban:mock_multi_format"] [data-action="open-film"]').click()
  const version = page.locator('.ver-row').last()
  const file = await version.getAttribute('data-file-uid')
  for (const action of ['locate', 'play-file']) {
    const button = version.locator(`[data-action="${action}"]`)
    await button.press('Enter')
    if (action === 'locate') {
      await page.locator('[data-app-drive-active="true"] [data-action="back-to-library"]').click()
    }
    else {
      await page.waitForURL(/#\/video\//)
      await page.goBack()
    }
    await page.waitForFunction(({ action, file }) => {
      const target = document.activeElement
      return target.dataset.action === action && target.closest('.ver-row')?.dataset.fileUid === file
    }, { action, file }, { timeout: 5000 })
  }
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 568, height: 320 })
  const manage = version.locator('[data-action="manage-file"]')
  await manage.scrollIntoViewIfNeeded()
  await manage.press('Enter')
  const menu = page.getByRole('menu', { name: '文件管理' })
  await menu.waitFor()
  await page.keyboard.press('End')
  const expectLastVisible = () => page.waitForFunction(() => {
    const last = Array.from(document.querySelectorAll('[aria-label="文件管理"] [role="menuitem"]')).at(-1)
    if (!last || document.activeElement !== last)
      return false
    const rect = last.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight
      && last.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
  }, undefined, { timeout: 5000 })
  await expectLastVisible()
  await page.setViewportSize({ width: 320, height: 568 })
  await expectLastVisible()
  await page.setViewportSize({ width: 568, height: 320 })
  await expectLastVisible()
  await page.keyboard.press('/')
  assert.ok(await menu.getByRole('menuitem').last().evaluate(el => el === document.activeElement), '文件管理菜单打开时搜索不能抢走焦点')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await page.setViewportSize(viewport)
  await page.locator('[data-action="back-home"]').click()
  await page.locator('#rail-all').waitFor()
}

export async function verifyLibrarySidebar(page, origin, capture) {
  await page.setViewportSize({ width: 1440, height: 670 })
  await scanVideoFolder(page, `${origin}/#/library`)
  const normalLink = libraryNav(page).getByRole('link', { name: '影库', exact: true })
  const auditLink = libraryNav(page).getByRole('link', { name: /^\d+ 项待处理，查看匹配记录$/ })
  const panel = page.locator('[data-media-library-panel]')
  const scroll = page.locator('[data-app-library-home] [data-app-library-scroll]')
  await auditLink.waitFor()
  const scrollTop = await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  assert.ok(scrollTop > 0, '影库应先滚离起点')

  async function leaveLibrary() {
    await fileNav(page).getByRole('link', { name: '全部文件', exact: true }).click()
    await page.waitForURL(/#\/drive\/?$/)
  }

  async function expectPlainLibrary() {
    await page.waitForURL(`${origin}/#/library`)
    await panel.waitFor({ state: 'hidden' })
  }

  async function expectAudit() {
    await page.waitForURL(/#\/library\?panel=results/)
    await panel.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  }

  await leaveLibrary()
  await normalLink.getByText('影库', { exact: true }).click()
  await expectPlainLibrary()
  await page.waitForFunction(top => document.querySelector('[data-app-library-home] [data-app-library-scroll]')?.scrollTop === top, scrollTop)
  await leaveLibrary()
  await normalLink.locator('[aria-hidden="true"]').click()
  await expectPlainLibrary()
  await leaveLibrary()
  const row = await normalLink.locator('..').boundingBox()
  assert.ok(row)
  await page.mouse.click(row.x + row.width - 2, row.y + row.height / 2)
  await expectPlainLibrary()
  await leaveLibrary()
  const badge = await auditLink.boundingBox()
  assert.ok(badge && badge.y > row.y + 2)
  await page.mouse.click(badge.x + badge.width / 2, badge.y - 3)
  await expectPlainLibrary()

  await leaveLibrary()
  await normalLink.focus()
  await page.keyboard.press('Enter')
  await expectPlainLibrary()
  await normalLink.focus()
  await page.keyboard.press('Tab')
  assert.equal(await auditLink.evaluate(el => el === document.activeElement), true)
  await page.keyboard.press('Enter')
  await expectAudit()
  await panel.getByRole('button', { name: '关闭面板' }).click()
  await expectPlainLibrary()

  await leaveLibrary()
  await auditLink.click()
  await expectAudit()
  await panel.getByRole('button', { name: '关闭面板' }).click()
  await expectPlainLibrary()
  await openScanPanel(page)
  await panel.getByRole('button', { name: '匹配记录', exact: true }).click()
  await expectAudit()
  await panel.getByRole('button', { name: '关闭面板' }).click()
  await expectPlainLibrary()

  await verifyVersionActions(page)
  const poster = page.locator('#rail-all [data-action="open-film"]').nth(4)
  await poster.click()
  await page.locator('[data-app-library-detail]').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goBack()
  await poster.waitFor()
  assert.ok(await poster.evaluate((button) => {
    const rect = button.getBoundingClientRect()
    return document.activeElement === button && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), '缩窄窗口后返回首页应能看见刚才打开的影片')
  await page.setViewportSize({ width: 1440, height: 670 })
  await leaveLibrary()
  await page.setViewportSize({ width: 390, height: 844 })
  const openMenu = page.getByRole('button', { name: '打开菜单', exact: true })
  await openMenu.click()
  await normalLink.click()
  await expectPlainLibrary()
  const drawer = page.getByRole('dialog', { name: '导航菜单', exact: true })
  await drawer.waitFor({ state: 'hidden' })
  await openMenu.click()
  await auditLink.click()
  await expectAudit()
  await drawer.waitFor({ state: 'hidden' })
  await panel.locator('[data-ml-audit-retry-count]').waitFor()
  assert.ok(await panel.locator('.ml-audit-group').evaluateAll(labels =>
    labels.length === 2 && labels.every(el => el.clientWidth >= el.scrollWidth)), '处理方式与数量应完整显示')
  await capture?.('library-sidebar-audit')

  await page.goto(`${origin}/#/library?panel=results&panelTab=unmatched`)
  await expectAudit()
  assert.equal(await panel.getByRole('radio', { name: /^未匹配/ }).isChecked(), true)
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(`${origin}/#/library?panel=pick`)
  await panel.locator('[data-ml-folder-enter="100"]').waitFor()
  await panel.locator('[data-ml-back-btn]').press('Shift+Tab')
  assert.ok(await panel.locator('[data-ml-folder-confirm]').evaluate((button) => {
    const view = button.closest('.ml-body').getBoundingClientRect()
    const rect = button.getBoundingClientRect()
    return document.activeElement === button && rect.top >= view.top && rect.bottom <= view.bottom
  }), '反向 Tab 到目录列表底部时，完成按钮应滚入视口')
  await page.goto(`${origin}/bench.html`)
  const reason = '请求影片资料时发生错误，无法连接到影片资料服务，请检查网络连接并稍后再试。'
  await page.evaluate(failureReason => window.__guiBench.seedApp({ size: 100, pending: 0, failed: 36, failureReason }), reason)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`${origin}/#/library?panel=results&panelTab=failed&panelSize=30`)
  const failure = panel.locator('.ml-status-failed').filter({ hasText: reason }).first()
  await failure.waitFor()
  assert.ok(await failure.evaluate((el) => {
    const row = el.closest('.ml-log-row')
    return row.scrollWidth <= row.clientWidth && el.scrollWidth <= el.clientWidth
  }), '失败原因应在记录内换行，不应撑宽面板或覆盖重试按钮')
  const pagination = panel.getByRole('navigation', { name: '匹配记录分页' })
  await panel.locator('[data-ml-retry-failed]').focus()
  for (let i = 0; i < 6; i++) {
    for (const selector of ['[data-ml-audit-row]', '[data-ml-correct]', '[data-ml-retry-row]']) {
      await page.keyboard.press('Tab')
      assert.ok(await pagination.evaluate((el, selector) => {
        const target = document.activeElement
        return target.matches(selector) && target.getBoundingClientRect().bottom <= el.getBoundingClientRect().top
      }, selector), `按 Tab 聚焦的 ${selector} 不能被底部分页条遮挡`)
    }
  }
  await page.goto(`${origin}/#/library?panel=results&panelSize=30`)
  const next = pagination.getByRole('button', { name: '下一页' })
  await next.focus()
  for (const number of [2, 3]) {
    await page.keyboard.press('Enter')
    await page.waitForURL(new RegExp(`panelPage=${number}\\b`))
    await page.waitForFunction(() => document.querySelector('[data-media-library-audit] nav button[aria-label="下一页"]:enabled'))
    assert.ok(await next.evaluate(el => document.activeElement === el), '匹配记录翻页后应能继续用键盘翻页')
  }
  const auditScrollTop = () => panel.locator('.ml-body').evaluate(el => el.scrollTop)
  const beforeTab = await auditScrollTop()
  await page.keyboard.press('Tab')
  assert.ok(await pagination.locator('select').evaluate(el => document.activeElement === el))
  assert.equal(await auditScrollTop(), beforeTab, '在底部分页条内切换焦点不应滚动匹配记录')
  process.stdout.write('影库侧栏文字、图标、空白区、键盘、浏览位置恢复、折叠菜单及匹配记录深链通过。\n')
}

export async function verifyLibraryFavorites(page, origin, capture) {
  await scanVideoFolder(page, `${origin}/#/library`)
  const rail = page.locator('[data-rail-sec="all"] + [data-rail-sec="favorites"]')
  const titles = rail.locator('.lib-pcard__title')
  await rail.waitFor()
  assert.deepEqual(await titles.allTextContents(), ['本地演示'])

  async function toggle(selector, action) {
    await page.locator(selector).locator('[data-action="open-film"]').click()
    await page.locator('.ver-row [data-action="manage-file"]').click()
    await page.getByRole('menuitem', { name: action, exact: true }).click()
    await page.locator('[data-action="back-home"]').click()
    await page.locator('#rail-all').waitFor()
  }

  await toggle('#rail-all [data-film="douban:mock_interstellar"].lib-pcard', '收藏')
  await titles.nth(1).waitFor()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await rail.scrollIntoViewIfNeeded()
    assert.deepEqual(await titles.allTextContents(), ['星际远航', '本地演示'])
    const metrics = await page.evaluate(() => ['all', 'favorites'].map((id) => {
      const track = document.querySelector(`#rail-${id}`)
      return [track.clientWidth, track.querySelector('.lib-pcard').clientWidth]
    }))
    assert.deepEqual(metrics[1], metrics[0])
    await capture?.(`library-favorites-${width}`)
  }
  await page.setViewportSize({ width: 568, height: 320 })
  await rail.locator('[data-action="rail-view-all"]').click()
  const play = page.locator('[data-app-lib-view-all="favorites"] [data-action="play-film"]')
  await play.nth(1).waitFor()
  await play.first().focus()
  await page.locator('.lib-list-filters[data-compact]').waitFor()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  assert.ok(await play.nth(1).evaluate((button) => {
    const rect = button.getBoundingClientRect()
    const filters = document.querySelector('.lib-list-filters').getBoundingClientRect()
    return document.activeElement === button && rect.top >= filters.bottom
      && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), '横屏按 Tab 浏览收藏时，播放按钮应完整显示在筛选栏下方')
  await page.goBack()
  await rail.waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await toggle('#rail-favorites .lib-pcard[data-film="douban:mock_interstellar"]', '取消收藏')
  assert.deepEqual(await titles.allTextContents(), ['本地演示'])
  await toggle('#rail-favorites .lib-pcard', '取消收藏')
  await rail.waitFor({ state: 'detached' })
  await page.locator('[data-rail-sec="all"] + [data-rail-sec="top"]').waitFor()
  await capture?.('library-favorites-empty')
}

async function waitForGenreBar(page) {
  await page.waitForFunction(() => document.querySelector('.lib-list-genre-bar')?.getAnimations().length === 0)
}

async function genreDragPoint(row, startOn) {
  return row.evaluate((el, startOn) => {
    const viewport = el.getBoundingClientRect()
    const y = viewport.top + viewport.height / 2
    const chips = [...el.querySelectorAll('button')]
    const points = chips.flatMap((chip, index) => {
      const box = chip.getBoundingClientRect()
      if (startOn === 'gap') {
        const next = chips[index + 1]?.getBoundingClientRect()
        return next ? [(box.right + next.left) / 2] : []
      }
      const text = document.createRange()
      text.selectNodeContents(chip)
      const rect = text.getBoundingClientRect()
      return [rect.left + rect.width / 2]
    })
    const x = points.find((x) => {
      if (x < viewport.left + 100 || x > viewport.right - 85)
        return false
      const hit = document.elementFromPoint(x, y)
      return startOn === 'gap' ? hit === el : hit?.parentElement === el && hit.matches('button')
    })
    return x === undefined ? null : { x, y }
  }, startOn)
}

async function dragGenres(page, row, touchSession, startOn, distance, name) {
  const point = await genreDragPoint(row, startOn)
  assert.ok(point, `${name}: missing ${startOn} hit target`)
  const { x, y } = point
  const readLeft = () => row.evaluate(el => el.scrollLeft)
  const before = await readLeft()
  if (touchSession) {
    await touchSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  }
  else {
    await page.mouse.move(x, y)
    await page.mouse.down()
  }
  const samples = []
  for (const fraction of [0.5, 1]) {
    const nextX = x - distance * fraction
    if (touchSession)
      await touchSession.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nextX, y }] })
    else
      await page.mouse.move(nextX, y, { steps: 4 })
    const previous = samples.at(-1) ?? before
    const direction = Math.sign(distance)
    await page.waitForFunction(({ previous, direction }) => {
      const left = document.querySelector('.lib-quick-genres')?.scrollLeft
      return (left - previous) * direction > 4
    }, { previous, direction }, { timeout: 3000 }).catch(async (error) => {
      throw new Error(`${name}: ${startOn} distance=${distance}, scrollLeft ${previous} → ${await readLeft()} with pointer held`, { cause: error })
    })
    samples.push(await readLeft())
  }
  if (touchSession) {
    /** 手指停住后再松开，检查松手本身是否改变位置。 */
    await page.waitForTimeout(180)
    await touchSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  else {
    await page.mouse.up()
  }
  await page.waitForTimeout(180)
  const after = await readLeft()
  assert.ok(Math.abs(after - samples.at(-1)) <= 1, `${name}: scrollLeft changed on release: ${samples.at(-1)} → ${after}`)
  console.log(`${name} ${startOn} ${distance > 0 ? 'left' : 'right'}: ${[before, ...samples, after].join(' → ')} px`)
}

async function verifyHorizontalGenreFade(page, row, state, name, capture) {
  const position = await page.waitForFunction((state) => {
    const el = document.querySelector('.lib-quick-genres')
    if (!el)
      return false
    const left = el.scrollLeft
    const end = el.scrollWidth - el.clientWidth
    const style = getComputedStyle(el)
    const fade = el.hasAttribute('data-fade-left')
    if (state === 'fits')
      return end <= 1 && !fade && style.maskImage === 'none' && { left, end }
    if (state === 'left')
      return end > 1 && left <= 1 && !fade && style.maskImage.includes('0px') && { left, end }
    return (state === 'right' ? left >= end - 1 : left > 1 && left < end - 1)
      && end > 1 && fade && style.getPropertyValue('--genre-fade-left').trim() === '23px' && { left, end }
  }, state, { timeout: 5000 })
  console.log(`${name} fade ${state}: ${JSON.stringify(await position.jsonValue())}`)
  await row.waitFor()
  await capture?.(`${name}-fade-${state}`, page)
}

async function moveGenreBarToEdge(page, row, touchSession, direction) {
  const box = await row.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const distance = direction * await row.evaluate(el => el.scrollWidth - el.clientWidth)
  if (touchSession) {
    const travel = box.width - 50
    const startX = x + direction * travel / 2
    for (let swipe = 0; swipe < Math.ceil(Math.abs(distance) / (travel - 30)) + 2; swipe++) {
      const atEdge = await row.evaluate((el, direction) => direction > 0
        ? el.scrollWidth - el.clientWidth - el.scrollLeft <= 1
        : el.scrollLeft <= 1, direction)
      if (atEdge)
        break
      await touchSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] })
      for (const part of [0.25, 0.5, 0.75, 1]) {
        await touchSession.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX - direction * travel * part, y }] })
      }
      await touchSession.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
  }
  else {
    await page.mouse.move(x, y)
    await page.mouse.wheel(distance, 0)
  }
}

async function wheelGenres(page, row, name) {
  for (const startOn of ['text', 'gap']) {
    for (const delta of [96, -48]) {
      const point = await genreDragPoint(row, startOn)
      assert.ok(point, `${name}: missing ${startOn} wheel target`)
      const before = await row.evaluate(el => el.scrollLeft)
      await page.mouse.move(point.x, point.y)
      await page.mouse.wheel(delta, 0)
      await page.waitForFunction(({ before, delta }) => {
        const left = document.querySelector('.lib-quick-genres')?.scrollLeft
        return (left - before) * Math.sign(delta) > 4
      }, { before, delta })
      console.log(`${name} wheel ${startOn} ${delta}: ${before} → ${await row.evaluate(el => el.scrollLeft)} px`)
    }
  }
}

async function verifyGenrePositionOnStickyResize(page, row, capture) {
  const { x, y, width, left } = await row.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.bottom + 60, width: el.clientWidth, left: el.scrollLeft }
  })
  assert.ok(left > 4)
  await page.mouse.move(x, y)
  for (const [delta, compact] of [[140, true], [-140, false]]) {
    await page.mouse.wheel(0, delta)
    await page.waitForFunction(({ compact, width }) => {
      const row = document.querySelector('.lib-quick-genres')
      return row.closest('.lib-list-filters').hasAttribute('data-compact') === compact
        && (compact ? row.clientWidth < width : row.clientWidth === width)
    }, { compact, width })
    await waitForGenreBar(page)
    const after = await row.evaluate(el => el.scrollLeft)
    assert.equal(after, left, '吸顶题材栏宽度改变时应保留横向位置')
    console.log(`library-movie-genre-sticky ${compact ? 'compact' : 'full'}: ${left} → ${after} px`)
    await capture?.(`library-movie-genre-sticky-${compact ? 'compact' : 'full'}`, page)
  }
}

async function verifyGenreScrolling(browser, origin, capture) {
  for (const touch of [false, true]) {
    const context = await browser.newContext({
      viewport: { width: touch ? 390 : 1000, height: 844 },
      hasTouch: touch,
      isMobile: touch,
    })
    try {
      const page = await context.newPage()
      await page.goto(`${origin}/bench.html`)
      await page.evaluate(() => window.__guiBench.seedApp({ size: 240, pending: 0, failed: 0, longQuickGenres: true }))
      await page.goto(origin)
      await page.evaluate(async () => {
        const { world } = await import('/state.ts')
        for (let index = 0; index < 24; index++) {
          world.addFile({ id: String(800_000_000 + index), parentId: '0', name: `演示收藏${index}.mp4`, url: '/mock-assets/demo.mp4', size: 18297 }).starred = true
        }
      })
      const touchSession = touch ? await context.newCDPSession(page) : undefined
      for (const [kind, query] of [
        ...['movie', 'tv', 'anime', 'jav'].flatMap(category => [
          [category, `cat=${category}`],
          [`${category}-return`, `cat=${category}&profileFrom=%2Flibrary%3Fcat%3D${category}`],
        ]),
        ['all', 'view=all'],
        ['top', 'view=top'],
        ['search', `q=${encodeURIComponent('测试')}`],
        ['favorites', 'view=favorites'],
      ]) {
        await page.goto(`${origin}/#/library?${query}`)
        const row = page.getByRole('group', { name: '快捷题材' })
        const toggle = page.getByRole('button', { name: '展开全部题材' })
        const selected = row.locator('[aria-pressed="true"]')
        const name = `library-${kind}-genre-scroll-${touch ? 'touch' : 'mouse'}`
        await toggle.waitFor()
        // 退出移动端搜索时，顶栏展开会移动整行题材。等触点位置稳定再量坐标。
        await page.locator('.lib-home-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
        await waitForGenreBar(page)
        assert.ok(await row.evaluate(el => el.scrollWidth > el.clientWidth))
        assert.equal(await row.evaluate(el => el.scrollLeft), 0)
        if (kind === 'movie')
          await verifyHorizontalGenreFade(page, row, 'left', name, capture)
        for (const startOn of ['text', 'gap']) {
          for (const distance of [88, -54]) {
            await dragGenres(page, row, touchSession, startOn, distance, name)
            assert.equal(await selected.textContent(), '全部')
            assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
            assert.ok(!page.url().includes('genre='))
          }
        }
        if (!touch) {
          await wheelGenres(page, row, name)
          if (kind === 'movie')
            await verifyGenrePositionOnStickyResize(page, row, capture)
        }
        const { x, y, label, left: before } = await row.evaluate((el) => {
          const viewport = el.getBoundingClientRect()
          for (const chip of [...el.querySelectorAll('button[data-genre^="Genre "]')].reverse()) {
            const text = document.createRange()
            text.selectNodeContents(chip)
            const bounds = text.getBoundingClientRect()
            const x = bounds.left + bounds.width / 2
            const y = bounds.top + bounds.height / 2
            if (x < viewport.right - 8 && x > viewport.left + 8 && document.elementFromPoint(x, y) === chip)
              return { x, y, label: chip.textContent, left: el.scrollLeft }
          }
          throw new Error('No visible genre to select')
        })
        assert.ok(before > 0)
        if (touch)
          await page.touchscreen.tap(x, y)
        else
          await page.mouse.click(x, y)
        await page.waitForURL(/genre=/)
        assert.equal(await selected.textContent(), label)
        assert.equal(await page.locator('.lib-poster-grid .lib-pcard').count(), 1)
        const after = await row.evaluate(el => el.scrollLeft)
        assert.equal(after, before)
        console.log(`${name} select ${label}: ${before} → ${after} px`)
        if (kind === 'movie') {
          await verifyHorizontalGenreFade(page, row, 'middle', name, capture)
          await moveGenreBarToEdge(page, row, touchSession, 1)
          await verifyHorizontalGenreFade(page, row, 'right', name, capture)
          await moveGenreBarToEdge(page, row, touchSession, -1)
          await verifyHorizontalGenreFade(page, row, 'left', name, capture)
          await page.goto(`${origin}/#/library?cat=movie&q=${encodeURIComponent('复用影片0')}`)
          await verifyHorizontalGenreFade(page, row, 'fits', name, capture)
        }
      }
      if (touch) {
        const refine = encodeURIComponent(JSON.stringify({ score: ['8'] }))
        await page.goto(`${origin}/#/library?view=top&refine=${refine}`)
        await page.setViewportSize({ width: 390, height: 320 })
        await page.locator('.lib-list-filters [data-chip]').first().waitFor()
        const head = page.locator('.lib-list-filters[data-task-overlap] .lib-result-head')
        await head.waitFor()
        await page.locator('.lib-home-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
        const height = (await head.boundingBox()).height
        await page.locator('[data-app-library-scroll]').evaluate(el => el.scrollTop = 48)
        await page.locator('.lib-list-filters[data-compact]').waitFor()
        assert.equal((await head.boundingBox()).height, height, '带返回键的筛选栏滚动时不应多占一行')
        await page.locator('[data-app-lib-pagination] .lib-results-dock__pagination').waitFor()
        // 带已选条件的矮屏列表应能同时容纳分类、完整播放按钮和分页条。
        for (const [width, height] of [[320, 320], [320, 375], [568, 320], [812, 320]]) {
          await page.setViewportSize({ width, height })
          await page.locator('.lib-home-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
          await page.waitForFunction(() => {
            const nav = document.querySelector('.lib-category-nav')
            const top = document.querySelector('.lib-list-filters').getBoundingClientRect().bottom
            const bottom = document.querySelector('.lib-results-dock__pagination').getBoundingClientRect().top
            const play = document.querySelector('.lib-poster-grid .lib-card-play')
            return nav.scrollWidth <= nav.clientWidth && play.offsetHeight > 0 && bottom - top >= play.offsetHeight
          }, undefined, { timeout: 5000 })
        }
      }
    }
    finally {
      await context.close()
    }
  }
}

async function verifyGenreFades(page, row, overflow, capture) {
  const end = await row.evaluate(el => el.scrollHeight - el.clientHeight)
  assert.equal(end > 1, overflow)
  const states = overflow ? [['top', 0, false, true], ['middle', end / 2, true, true], ['bottom', end, true, false]] : [['fits', 0, false, false]]
  const box = await row.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (const [name, delta, top, bottom] of states) {
    if (delta)
      await page.mouse.wheel(0, delta)
    await page.waitForFunction(({ top, bottom }) => {
      const el = document.querySelector('.lib-list-genre-bar[data-expanded] .lib-quick-genres')
      return el && el.hasAttribute('data-fade-top') === top && el.hasAttribute('data-fade-bottom') === bottom
        && (getComputedStyle(el).maskImage !== 'none') === (top || bottom)
    }, { top, bottom })
    await capture?.(`library-genres-fade-${name}`)
  }
}

async function verifyQuickGenres(page, capture) {
  const row = page.getByRole('group', { name: '快捷题材' })
  const toggle = page.locator('.lib-list-genre-bar > button')
  const choices = row.locator('button')
  const selected = row.locator('[aria-pressed="true"]')
  const category = async (key) => {
    await page.locator(`[data-category="${key}"]`).click()
    await page.waitForURL(new RegExp(`cat=${key}`))
  }
  const movie = ['全部', '科幻', '冒险', '剧情', '悬疑', '实验', '纪录', '家庭']
  const jav = ['全部', '剧情', '悬疑', ...Array.from({ length: 200 }, (_, i) => `演示题材 ${i + 1}`)]
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 760 })
    for (const [key, labels, choice, count] of [['movie', movie, '科幻', 3], ['jav', jav, '演示题材 200', 1]]) {
      await category(key)
      assert.deepEqual((await choices.allTextContents()).sort(), [...labels].sort())
      const expand = key === 'jav' || width === 375
      if (expand) {
        await toggle.click()
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
        await waitForGenreBar(page)
        assert.equal(await page.getByRole('dialog').count(), 0)
        // 浏览器聚焦吸顶按钮时可能滚动页面。回到页首检查换行是否推开海报。
        await page.locator('[data-app-library-scroll]').evaluate(el => el.scrollTop = 0)
        await page.waitForFunction(() => {
          const header = document.querySelector('.lib-home-header')
          return !header.hasAttribute('data-scrolled') && !header.getAnimations().length
        })
        assert.ok(await row.evaluate((el) => {
          const poster = document.querySelector('.lib-poster-grid .lib-pcard')
          return el.lastElementChild.offsetTop > el.firstElementChild.offsetTop
            && el.scrollWidth <= el.clientWidth
            && el.getBoundingClientRect().bottom <= poster.getBoundingClientRect().top
            && poster.getBoundingClientRect().top < innerHeight
        }), '题材应原位换行，保留海报可见空间')
        await capture?.(`library-genres-${key}-${width}`)
        if ((key === 'jav' && width === 1280) || key === 'movie')
          await verifyGenreFades(page, row, key === 'jav', capture)
        await toggle.click()
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
        await waitForGenreBar(page)
        assert.ok(await row.evaluate(el => el.lastElementChild.offsetTop === el.firstElementChild.offsetTop))
        await toggle.click()
        await waitForGenreBar(page)
      }
      else {
        assert.equal(await toggle.count(), 0)
      }
      await row.getByRole('button', { name: choice, exact: true }).click()
      await page.waitForURL(/genre=/)
      assert.equal(await selected.textContent(), choice)
      assert.equal(await page.locator('.lib-poster-grid .lib-pcard').count(), count)
      assert.ok(await selected.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const viewport = el.parentElement.getBoundingClientRect()
        return rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1
      }), '选中末项后收起仍应看得见')
      await capture?.(`library-genres-${key}-selected-${width}`)
    }
    await category('movie')
    assert.equal(await selected.textContent(), '科幻')
    assert.deepEqual((await choices.allTextContents()).sort(), [...movie].sort())
    await row.getByRole('button', { name: '全部', exact: true }).click()
    await page.waitForURL(url => !url.hash.includes('genre='))
    await category('tv')
    await page.locator('[data-app-lib-empty]').waitFor()
    assert.equal(await row.count(), 0)
    assert.equal(await toggle.count(), 0)
    await capture?.(`library-genres-empty-${width}`)
    await category('jav')
    assert.equal(await selected.textContent(), '演示题材 200')
    assert.deepEqual(await choices.allTextContents(), jav)
    await row.getByRole('button', { name: '全部', exact: true }).click()
    await page.waitForURL(url => !url.hash.includes('genre='))
  }
}

async function verifyCrossSourceActors(page, origin, capture) {
  await page.goto(`${origin}/#/library?cat=jav`)
  await page.locator('.lib-poster-grid .lib-pcard[data-film]').first().waitFor()
  await page.locator('.lib-list-filter-trigger').click()
  const dialog = page.getByRole('dialog', { name: '筛选', exact: true })
  await dialog.getByRole('button', { name: /^编号/ }).click()
  const codes = page.getByRole('dialog', { name: '编号', exact: true })
  const shortPrefix = codes.locator('.lib-advanced-choices button').filter({ has: page.getByText('TST', { exact: true }) })
  await codes.getByText('TSTX', { exact: true }).waitFor()
  const prefixCount = Number(await shortPrefix.locator('small').textContent())
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 568, height: 270 })
  await codes.locator('.ui-dialog__panel').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.ok(await codes.locator('.lib-advanced-choices button').first().evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return [rect.top + 1, rect.bottom - 1].every(y => el.contains(document.elementFromPoint(rect.x + rect.width / 2, y)))
  }), '矮屏查找编号时，候选列表至少应完整显示第一行')
  const lookup = codes.getByRole('searchbox', { name: '查找编号' })
  await lookup.fill('non-matching')
  const message = codes.getByRole('heading', { name: '没有找到匹配的编号' })
  assert.ok(await message.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), '矮屏查无结果时应能直接看到提示')
  await codes.locator('.lib-advanced-choices').getByRole('button', { name: '清空查找' }).click()
  assert.equal(await lookup.inputValue(), '')
  await shortPrefix.click()
  await page.setViewportSize(viewport)
  assert.equal(await dialog.getByRole('button', { name: /^查看/ }).textContent(), `查看 ${prefixCount} 部`, '短前缀的计数也要包含所有以它开头的编号')
  await dialog.getByRole('button', { name: '全部重置' }).click()
  await dialog.getByRole('button', { name: /^演员/ }).click()
  const picker = page.getByRole('dialog', { name: /^演员/ })
  const choice = picker.locator('.lib-advanced-choices button').filter({ hasText: '夏川' })
  await choice.first().waitFor()
  assert.equal(await choice.count(), 1)
  assert.equal(await choice.locator('small').textContent(), '3')
  await choice.click()
  await picker.getByRole('button', { name: /^完成/ }).click()
  await dialog.getByRole('button', { name: /^查看/ }).click()
  await page.waitForURL(/refine=/)
  const grid = page.locator('[data-app-lib-result-grid]:has(.lib-pcard)')
  const ids = () => grid.evaluate(el => [...el.querySelectorAll('.lib-pcard')].map(node => node.dataset.film).sort())
  const expected = await ids()
  assert.equal(expected.length, 3)
  await capture?.('library-actor-both-sources')
  for (const key of expected) {
    await page.locator(`.lib-poster-grid [data-film="${key}"] .lib-pcard__open`).click()
    await page.getByRole('link', { name: '夏川', exact: true }).click()
    await page.waitForURL(url => url.hash.startsWith('#/library?') && url.hash.includes('profileFrom='))
    assert.deepEqual(await ids(), expected)
  }
  const refine = encodeURIComponent(JSON.stringify({ actor: ['url:https://bus.example/star/b'] }))
  await page.goto(`${origin}/#/library?cat=jav&refine=${refine}`)
  await page.reload()
  assert.deepEqual(await ids(), expected)
}

export async function verifyLibraryFilters(page, origin, capture) {
  await verifyGenreScrolling(page.context().browser(), origin, capture)
  await scanVideoFolder(page, `${origin}/?mlGenres=long#/library`)
  await verifyQuickGenres(page, capture)
  await page.setViewportSize({ width: 1280, height: 760 })
  const open = page.locator('.lib-list-filter-trigger')
  const dialog = page.getByRole('dialog', { name: '筛选', exact: true })
  const content = dialog.locator('.ui-dialog__content')
  const genres = dialog.locator('.lib-advanced-genres button')
  const close = dialog.getByRole('button', { name: '关闭', exact: true })
  const confirm = dialog.getByRole('button', { name: /^查看/ })
  const reset = dialog.getByRole('button', { name: '全部重置' })
  const footer = dialog.locator('.ui-dialog__actions')
  const track = dialog.locator('[data-ui-scrollbar-track="y"]:visible')

  await page.locator('[data-category="movie"]').click()
  await open.click()
  await content.hover()
  assert.equal(await content.evaluate(el => el.scrollHeight - el.clientHeight), 0)
  assert.equal(await track.count(), 0, '短列表不应显示滑块')
  await close.click()
  await dialog.waitFor({ state: 'hidden' })

  const moviePage = page.url()
  await page.locator('[data-category="jav"]').click()
  await page.waitForURL(/cat=jav/)
  const javPage = page.url()
  await open.click()
  await dialog.getByRole('button', { name: /^演员/ }).click()
  await page.locator('.lib-advanced-query input').waitFor()
  await page.goBack()
  await page.waitForURL(moviePage)
  await page.waitForFunction(() => !document.querySelector('.lib-advanced-picker, .lib-advanced-fields'), undefined, { timeout: 5000 })
  await page.goForward()
  await page.waitForURL(javPage)
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 760 })
    await open.click()
    await dialog.locator('.ui-dialog__panel').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    await content.hover()
    await track.first().waitFor()
    assert.equal(await track.count(), 1)
    const inset = width === 1280 ? 24 : 20
    assert.ok(await track.evaluate((el) => {
      const panel = el.closest('.ui-dialog').querySelector('.ui-dialog__panel')
      const innerRight = panel.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(panel).borderRightWidth)
      return Math.abs(el.getBoundingClientRect().right - innerRight) < 1
    }), '纵向滚动条应贴齐弹窗右内沿')
    assert.ok(await content.evaluate((el, padding) => {
      const panel = el.closest('.ui-dialog__panel')
      const fields = el.querySelector('.lib-advanced-fields').getBoundingClientRect()
      const gutter = padding + Number.parseFloat(getComputedStyle(panel).borderRightWidth)
      const { left, right } = panel.getBoundingClientRect()
      return Math.abs(fields.left - left - gutter) < 1
        && Math.abs(right - fields.right - gutter) < 1
        && el.scrollWidth === el.clientWidth
    }, inset + 3), '内容两侧应保留原有边距，且没有横向溢出')
    assert.equal(await footer.getByRole('button').count(), 2)
    const resetBounds = await reset.boundingBox()
    const confirmBounds = await confirm.boundingBox()
    assert.ok(resetBounds && confirmBounds
      && resetBounds.x + resetBounds.width < confirmBounds.x
      && Math.abs(resetBounds.y + resetBounds.height / 2 - confirmBounds.y - confirmBounds.height / 2) < 1, '重置和查看按钮应保持同排')
    assert.ok(await confirm.evaluate(el => Math.abs(el.getBoundingClientRect().right - el.parentElement.getBoundingClientRect().right) < 1), '查看按钮应填满底栏剩余宽度')
    assert.equal(await content.evaluate(el => getComputedStyle(el).scrollbarWidth), 'none', '覆盖式滑块出现时不应同时显示原生滚动条')
    const scrollers = await dialog.evaluate(el => [...el.querySelectorAll('*')]
      .filter(node => node.scrollHeight > node.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(node).overflowY))
      .length)
    assert.equal(scrollers, 1, '弹窗应只有一个纵向滚动区')
    await capture?.(`library-filters-${width}`)

    await genres.nth(1).click()
    const background = page.locator('[data-app-library-scroll]')
    const top = await background.evaluate(el => el.scrollTop)
    await content.hover()
    await page.mouse.wheel(0, await content.evaluate(el => el.scrollHeight))
    await page.waitForFunction(() => {
      const el = document.querySelector('dialog[open] .ui-dialog__content')
      return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    })
    assert.equal(await background.evaluate(el => el.scrollTop), top)
    assert.equal(await genres.last().textContent(), '演示题材 200')
    assert.ok(await genres.last().evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const viewport = el.closest('.ui-dialog__content').getBoundingClientRect()
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom
    }), '滚到底时末项应完整可见')
    await genres.last().click()
    assert.deepEqual(await confirm.boundingBox(), confirmBounds, '滚动内容时底栏位置应保持固定')
    await capture?.(`library-filters-bottom-${width}`)
    const originalUrl = page.url()
    await close.click()
    await dialog.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.matches('.lib-list-filter-trigger'))
    assert.equal(page.url(), originalUrl, '关闭弹窗应丢弃未确认的选项')
    await open.click()
    assert.equal(await genres.first().getAttribute('aria-pressed'), 'true')
    await genres.nth(1).click()
    await genres.last().click()
    await dialog.getByRole('button', { name: /^演员/ }).click()
    const picker = page.getByRole('dialog', { name: /^演员/ })
    assert.equal(await picker.locator('.lib-advanced-choices').evaluate(el => getComputedStyle(el).scrollbarWidth), 'none', '二级列表也应沿用公共滚动条')
    await picker.getByRole('button', { name: '取消' }).click()
    await confirm.click()
    await page.waitForURL(/refine=/)
    await open.click()
    assert.equal(await genres.nth(1).getAttribute('aria-pressed'), 'true')
    assert.equal(await genres.last().getAttribute('aria-pressed'), 'true')
    await reset.click()
    await confirm.click()
    await page.waitForURL(url => !url.hash.includes('refine='))
    console.log(`影库筛选弹窗 ${width}px：滚动条贴右内沿、内容边距、底栏、关闭回焦和筛选操作均通过。`)
  }

  await page.setViewportSize({ width: 1280, height: 760 })
  await page.locator('.lib-poster-grid .lib-pcard__open').click()
  const detail = page.locator('[data-app-film-detail]')
  const detailGenres = detail.locator('.lib-dt-genres')
  await detailGenres.getByRole('button', { name: /^展开题材/ }).waitFor()
  assert.equal(await detailGenres.locator('a.lib-dt-text-link').count(), 202)
  const poster = detail.locator('.lib-dt-poster')
  assert.ok(await poster.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const info = el.parentElement.querySelector('.lib-dt-info').getBoundingClientRect()
    return Math.abs(rect.top - info.top) <= 1 && rect.right <= info.left && rect.bottom < innerHeight
  }), '长题材列表不应将详情左侧海报推离首屏')
  await page.waitForFunction(() => {
    const image = document.querySelector('.lib-dt-poster img.is-loaded')
    return image && getComputedStyle(image).opacity === '1'
  })
  await capture?.('library-genres-detail-1280')
  await page.setViewportSize({ width: 375, height: 760 })
  await poster.waitFor({ state: 'hidden' })
  assert.ok(await detail.locator('h1').evaluate(el => el.getBoundingClientRect().bottom < innerHeight))
  await capture?.('library-genres-detail-375')

  const refine = encodeURIComponent(JSON.stringify({ category: ['movie'], year: ['2026'] }))
  await page.goto(new URL(`#/library?q=no-such-movie&tag=1&refine=${refine}`, page.url()).href)
  await page.locator('[data-chip="tag"]', { hasText: '演示素材' }).waitFor()
  await open.click()
  await dialog.waitFor()
  const selected = () => dialog.locator('select option:checked').allTextContents()
  assert.deepEqual(await selected(), ['电影', '2026', '全部', '全部', '演示素材'], '搜索结果为空时筛选框仍应显示生效中的选项')
  await dialog.getByRole('status').filter({ hasText: '没有符合这些条件的影片' }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: /重置/ }).count(), 1, '零结果只保留一个重置入口')
  await dialog.getByRole('button', { name: '重置筛选', exact: true }).click()
  await page.waitForURL(url => !url.hash.includes('refine=') && !url.hash.includes('tag='))
  await dialog.waitFor({ state: 'hidden' })
  assert.match(page.url(), /q=no-such-movie/, '重置筛选保留搜索词')
  assert.equal(await page.locator('[data-chip="tag"]').count(), 0)

  await page.goto(`${origin}/bench.html`)
  await page.evaluate(() => window.__guiBench.seedApp({
    size: 300,
    pending: 0,
    failed: 0,
    crossSourceActors: true,
    overlappingCodePrefixes: true,
    longMovieGenres: true,
  }))
  await verifyCrossSourceActors(page, origin, capture)
  for (const [width, query] of [[1280, 'cat=tv'], [375, 'cat=jav&sort=rating']]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(`${origin}/#/library?${query}`)
    await page.locator('.lib-poster-grid .lib-pcard[data-film]').first().waitFor()
    const scroll = page.locator('[data-app-library-scroll]')
    const filters = page.locator('.lib-list-filters')
    await filters.locator('.lib-genre-chip').first().waitFor()
    await page.locator('.lib-match-ring').waitFor({ state: 'hidden' })
    await page.locator('.lib-home-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const measure = () => filters.evaluate((el) => {
      const header = document.querySelector('.lib-home-header')
      const chip = el.querySelector('.lib-genre-chip').getBoundingClientRect()
      const tools = el.querySelector('.lib-list-tools').getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      const poster = document.querySelector('.lib-poster-grid .lib-pcard').getBoundingClientRect()
      const viewport = el.closest('[data-app-library-scroll]')
      return {
        nav: header.getBoundingClientRect().bottom,
        top: rect.top,
        above: chip.top - rect.top,
        below: rect.bottom - chip.bottom,
        gap: poster.top - chip.bottom,
        poster: poster.top,
        inset: Number.parseFloat(getComputedStyle(viewport).scrollPaddingTop),
        bottom: rect.bottom - viewport.getBoundingClientRect().top,
        inline: tools.left >= chip.right && tools.top < chip.bottom && tools.bottom > chip.top,
        continuous: getComputedStyle(header, '::before').content === 'none'
          && getComputedStyle(el, '::before').maskImage !== 'none',
      }
    })
    const initial = await measure()
    assert.ok(Math.abs(initial.inset - initial.bottom) < 1, '键盘定位应避开导航与展开的题材栏')
    const wide = width > 740
    assert.ok(Math.abs(initial.gap - (wide ? 39 : 25.5)) < 1, `首张海报与题材按钮间距异常：${initial.gap}px`)
    await scroll.evaluate(el => el.scrollTop = 210)
    await page.locator('.lib-home-header[data-scrolled="list"]').waitFor()
    await filters.locator('.lib-list-genre-bar').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    const layout = await measure()
    assert.ok(Math.abs(layout.inset - layout.bottom) < 1, '收起后应同步更新滚动容器的顶部留白')
    assert.ok(layout.continuous, '导航与题材应共用一层渐隐背景')
    assert.equal(layout.nav, initial.nav, '收起题材栏时主导航应保持原高')
    assert.equal(layout.top, layout.nav)
    assert.ok(layout.inline, '吸顶后题材和操作按钮应同排')
    assert.ok(Math.abs(layout.above - (wide ? 11 : 6.5)) < 1 && Math.abs(layout.below - (wide ? 19 : 12.5)) < 1, `吸顶后题材行上下留白异常：${JSON.stringify(layout)}`)
    assert.equal(await scroll.evaluate(el => el.scrollTop), 210)
    assert.equal(initial.poster - layout.poster, 210, '吸顶过渡不应额外移动海报')
    await capture?.(`library-sticky-${width}`)
    await filters.locator('.lib-sortbtn').click()
    await filters.getByRole('option', { name: '评分最高' }).waitFor()
    await page.keyboard.press('Escape')
    await open.click()
    await close.click()
  }
  await verifyExpandedGenreBackdrop(page, origin, capture)
  await verifyLibraryTaskTargets(page, origin)
}

async function verifyLibraryTaskTargets(page, origin) {
  const context = await page.context().browser().newContext({ hasTouch: true, isMobile: true })
  try {
    const phone = await context.newPage()
    await phone.goto(`${origin}/bench.html`)
    await phone.waitForFunction(() => window.__guiBench)
    await phone.evaluate(() => window.__guiBench.seedApp({ size: 100, pending: 150, failed: 0, longMovieGenres: true }))
    await phone.goto(`${origin}/?recent=library&mlDelay=5000#/library`)
    await phone.locator('#rail-all').waitFor()

    /** 直接点当前视口里的中心，避免自动滚动掩盖悬浮任务遮挡。 */
    async function tap(width, height, selector) {
      await phone.setViewportSize({ width, height })
      await phone.locator('.lib-home-header').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
      await phone.waitForFunction((selector) => {
        const el = document.querySelector(selector)
        const dock = document.querySelector('[data-app-task-entry]')
        if (!el || !dock?.offsetWidth)
          return false
        const rect = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      }, selector)
      const rect = await phone.locator(selector).boundingBox()
      await phone.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2)
    }

    assert.equal(await phone.locator('.lib-filters, .lib-sortbtn').count(), 0)
    await phone.locator('[data-category="movie"]').tap()
    await tap(720, 390, '.lib-list-filter-trigger')
    const dialog = phone.getByRole('dialog', { name: '筛选', exact: true })
    await dialog.getByRole('button', { name: '关闭' }).tap()
    await dialog.waitFor({ state: 'hidden' })
    await tap(896, 414, '[data-menu="genre"]')
    await phone.locator('[data-menu="genre"][aria-expanded="true"]').waitFor()
    await phone.locator('[data-menu="genre"]').tap()
    await tap(568, 320, '.lib-detail-more > .lib-icon-btn')
    await phone.getByRole('button', { name: '查看进度', exact: true }).tap()
    const progress = phone.getByRole('dialog', { name: '匹配进度', exact: true })
    await progress.waitFor()
    assert.ok(await progress.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width === 300 && rect.left >= 16 && rect.right <= innerWidth - 16
    }))
    await phone.keyboard.press('Escape')
    await progress.waitFor({ state: 'hidden' })

    await tap(568, 320, '.lib-sortbtn')
    const titleOption = phone.getByRole('option', { name: '标题', exact: true })
    await titleOption.waitFor()
    assert.ok(await titleOption.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.bottom <= innerHeight && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), '横屏时最末排序选项应完整可见且能点到')
    await tap(568, 320, '[data-val="title"]')
    await phone.waitForURL(/sort=title/)

    await tap(365, 640, '.lib-sortbtn')
    await phone.getByRole('option', { name: '年份最新' }).tap()
    await phone.waitForURL(/sort=year/)
    for (const width of [365, 320]) {
      await phone.setViewportSize({ width, height: 540 })
      const label = phone.locator('.lib-sortbtn > span')
      assert.ok(await label.isVisible())
      assert.equal(await label.textContent(), '年份最新')
    }
    await phone.locator('[data-category="all"]').tap()
    await phone.locator('#rail-all').waitFor()
    assert.equal(await phone.locator('.lib-filters, .lib-sortbtn').count(), 0)
    await tap(320, 540, '[data-action="rail-view-all"][data-rail="all"]')
    await phone.waitForURL(/view=all/)
    const tasks = phone.getByRole('dialog', { name: '任务', exact: true })
    for (const name of ['离线任务', '上传任务']) {
      await phone.getByRole('button', { name: '打开任务' }).tap()
      await tasks.getByRole('button', { name }).tap()
      const panel = phone.getByRole('dialog', { name, exact: true })
      await panel.getByRole('button', { name: `收起${name}` }).tap()
      await panel.waitFor({ state: 'hidden' })
    }

    await verifyUploadFailureTargets(phone, tap)
  }
  finally {
    await context.close()
  }
}

/** 保持同一页面，从模拟中断到重试成功，覆盖任务入口宽度和窗口高度变化。 */
async function verifyUploadFailureTargets(phone, tap) {
  const button = name => phone.getByRole('button', { name, exact: true })
  const dock = phone.locator('[data-app-task-entry]')
  const badge = dock.locator('[data-task-failure-label]')
  const filter = phone.getByRole('dialog', { name: '筛选', exact: true })
  const file = '[fail]sample.txt'
  await phone.evaluate(() => {
    location.hash = '#/drive/0'
  })
  await button('打开任务').tap()
  await button('上传任务').tap()
  await button('上传').tap()
  const drop = phone.getByRole('dialog', { name: '上传', exact: true }).getByLabel('文件上传拖放区域')
  await drop.evaluate((el, name) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['mock'], name, { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  }, file)
  await button('上传（1）').tap()
  await button('收起上传任务').tap()
  await badge.waitFor()
  await phone.evaluate(() => {
    location.hash = '#/library'
  })
  await phone.locator('#rail-all').waitFor()
  assert.equal(await phone.locator('.lib-filters, .lib-sortbtn').count(), 0)
  await phone.locator('[data-category="movie"]').tap()
  const scroll = phone.locator('[data-app-library-scroll]')
  for (const height of [480, 540]) {
    await scroll.evaluate(el => el.scrollTop = 0)
    await tap(320, height, '.lib-list-filter-trigger')
    await filter.getByRole('button', { name: '关闭' }).tap()
    await filter.waitFor({ state: 'hidden' })
    const title = await phone.locator('.lib-result-head h2').boundingBox()
    const genres = await phone.locator('.lib-list-genre-bar').boundingBox()
    assert.ok(title.height <= 30 && title.y + title.height <= genres.y, '失败提示不应让标题换行或遮挡题材')
    await tap(320, height, '.lib-sortbtn')
    await phone.getByRole('option', { name: '年份最新' }).waitFor()
    await phone.keyboard.press('Escape')
  }
  await dock.getByRole('button', { name: /打开任务.*上传失败/ }).tap()
  await phone.getByRole('button', { name: /上传任务/ }).tap()
  await phone.getByRole('tab', { name: /已失败/ }).tap()
  await button(`重试 ${file}`).tap()
  await phone.getByRole('tab', { name: /已完成\s*1/ }).waitFor()
  await button('收起上传任务').tap()
  await button('打开任务').waitFor()
  await tap(320, 480, '[data-menu="genre"]')
  await phone.locator('[data-menu="genre"][aria-expanded="true"]').waitFor()
}

async function verifyExpandedGenreBackdrop(page, origin, capture) {
  const filters = page.locator('.lib-list-filters')
  const row = filters.locator('.lib-quick-genres')
  const scroll = page.locator('[data-app-library-scroll]')
  /** 题材高度动画结束后，浏览器还需按新的滚动范围更新伪元素的滚动时间线。 */
  const backdrop = async () => {
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lib-list-filters'), '::before').opacity === '1')
    return filters.evaluate((el) => {
      const style = getComputedStyle(el, '::before')
      return {
        color: style.backgroundColor,
        mask: style.maskImage,
        shadow: style.boxShadow,
        filter: style.backdropFilter,
        animation: style.animationName,
        opacity: style.opacity,
        top: el.getBoundingClientRect().top + Number.parseFloat(style.top),
        bottom: Number.parseFloat(style.bottom),
      }
    })
  }
  /** 直接点可见按钮，避免 Playwright 自动将吸顶按钮滚到页面中间。 */
  const toggle = async () => {
    const box = await filters.locator('[data-menu="genre"]').boundingBox()
    assert(box)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await waitForGenreBar(page)
  }
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 760 })
    await page.emulateMedia({ colorScheme: width === 1440 ? 'dark' : 'light' })
    await page.goto(`${origin}/#/library?cat=movie&genre=4K`)
    await row.locator('[data-genre="4K"][aria-pressed="true"]').waitFor()
    await page.locator('.lib-match-ring').waitFor({ state: 'hidden' })
    if (width === 1440)
      await toggle()
    await scroll.evaluate(el => el.scrollTop = 550)
    await page.locator('.lib-list-filters[data-compact]').waitFor()
    await filters.locator('.lib-list-genre-bar').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
    if (width === 375)
      await toggle()
    await filters.locator('.lib-list-genre-bar[data-expanded]').waitFor()
    const expanded = await backdrop()
    assert.ok(expanded.top <= 1 && expanded.bottom < 0, '背景应从导航延伸到题材栏下方')
    assert.equal(expanded.opacity, '1')
    assert.notEqual(expanded.mask, 'none')
    assert.equal(expanded.filter, 'none')
    assert.equal(expanded.shadow, 'none')
    await capture?.(`library-genres-sticky-${width}`)
    await row.evaluate(el => el.scrollTop = el.scrollHeight)
    assert.ok(await row.evaluate(el => el.scrollTop > 0 && el.lastElementChild.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1))
    await toggle()
    await filters.locator('[data-menu="genre"][aria-expanded="false"]').waitFor()
    assert.deepEqual(await backdrop(), expanded, '展开与收起应共用半透明渐隐背景和滚动动画')
    await capture?.(`library-genres-folded-${width}`)
    assert.equal(await scroll.evaluate(el => el.scrollTop), 550)
    assert.equal(await row.locator('[aria-pressed="true"]').textContent(), '4K')

    const button = filters.locator('[data-menu="genre"]')
    for (const delta of [120, -120]) {
      await toggle()
      await row.hover()
      await page.mouse.wheel(0, 160)
      await page.waitForFunction(() => document.querySelector('.lib-quick-genres').scrollTop > 0)
      assert.equal(await button.getAttribute('aria-expanded'), 'true', '题材内部滚动不能收起')
      const top = await scroll.evaluate(el => el.scrollTop)
      await page.mouse.move(width / 2, 560)
      await page.mouse.wheel(0, delta)
      await page.waitForFunction(({ top, delta }) => (document.querySelector('[data-app-library-scroll]').scrollTop - top) * delta > 0, { top, delta })
      await filters.locator('[data-menu="genre"][aria-expanded="false"]').waitFor({ timeout: 3000 })
      await waitForGenreBar(page)
      assert.equal(await row.locator('[aria-pressed="true"]').textContent(), '4K')
    }

    await toggle()
    assert.ok(await button.evaluate(async (el) => {
      const bar = el.parentElement
      const full = bar.offsetHeight
      el.click()
      await new Promise(requestAnimationFrame)
      const [fold] = bar.getAnimations()
      if (!fold)
        return false
      fold.pause()
      fold.currentTime = fold.effect.getTiming().duration / 2
      const half = bar.offsetHeight
      el.click()
      await new Promise(requestAnimationFrame)
      const [reopen] = bar.getAnimations()
      const start = Number.parseFloat(reopen?.effect.getKeyframes()[0].height)
      return half < full && half > el.offsetHeight && Math.abs(start - half) <= 1
    }), '收起中途重新展开应从当前高度继续')
    await waitForGenreBar(page)
    await button.focus()
    await page.keyboard.press('PageDown')
    await filters.locator('[data-menu="genre"][aria-expanded="false"]').waitFor({ timeout: 3000 })
    await waitForGenreBar(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.lib-list-genre-bar > button')).transitionDuration === '0s')
    assert.ok(await button.evaluate(async (el) => {
      await new Promise(requestAnimationFrame)
      el.click()
      await new Promise(requestAnimationFrame)
      return el.parentElement.offsetHeight > el.offsetHeight * 2 && !el.parentElement.getAnimations().length && !el.getAnimations().length
    }), '减少动态效果时直接展开，箭头与题材栏均无需过渡')
    await toggle()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  }
}

export async function verifyLibraryStills(page, origin, capture) {
  // 保留侧栏，让 6 张相关影片海报在桌面也能横向滚动。
  await page.setViewportSize({ width: 1200, height: 900 })
  await scanVideoFolder(page, `${origin}/#/library`)
  const state = await page.context().storageState({ indexedDB: true })
  // storageState 不能还原图片 Blob。手机端复用影库索引，从冷缓存加载封面。
  for (const site of state.origins) {
    if (site.indexedDB)
      site.indexedDB = site.indexedDB.filter(db => db.name !== '115master_cache_v2-dev')
  }
  const mobile = await page.context().browser().newContext({
    storageState: state,
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  try {
    await verifyStillsOnDevice(page, origin, false, capture)
    const phone = await mobile.newPage()
    await verifyStillsOnDevice(phone, origin, true, capture)
  }
  finally {
    await mobile.close()
  }
}

async function verifyStillsOnDevice(page, origin, touch, capture) {
  const device = touch ? 'mobile' : 'desktop'
  async function expectFades(rail, left, right) {
    await page.waitForFunction(({ el, left, right }) => {
      const style = getComputedStyle(el)
      return (style.maskImage !== 'none') === (left || right)
        && (style.getPropertyValue('--rail-fade-left').trim() === 'transparent') === left
        && (style.getPropertyValue('--rail-fade-right').trim() === 'transparent') === right
    }, { el: await rail.elementHandle(), left, right })
  }

  if (touch)
    await page.goto(`${origin}/#/library`)
  const home = page.locator('#rail-all')
  await home.scrollIntoViewIfNeeded()
  assert.equal(await page.locator('html').getAttribute('data-theme'), touch ? 'dark' : 'light')
  for (const [edge, fraction] of [['start', 0], ['middle', 0.5], ['end', 1]]) {
    await home.evaluate((el, fraction) => {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) * fraction
    }, fraction)
    await expectFades(home, fraction > 0, fraction < 1)
    await capture?.(`library-home-${device}-${edge}`, page)
  }
  const numbered = home.locator('.lib-pcard[data-numbered]').first()
  await numbered.scrollIntoViewIfNeeded()
  await numbered.locator('.lib-cover__image.is-loaded[src^="blob:"]').waitFor()
  if (!touch) {
    await page.setViewportSize({ width: 1800, height: 900 })
    await expectFades(home, false, false)
    await page.setViewportSize({ width: 1200, height: 900 })
    await expectFades(home, false, true)
    await home.focus()
    await page.keyboard.press('Tab')
    assert.equal(await home.evaluate(el => el.firstElementChild.contains(document.activeElement)), true)
  }

  const multi = `${origin}/#/library/film/douban:mock_multi_format`
  const firstStill = '**/mock-assets/films/dawn.jpg'
  const corrupt = '**/mock-assets/films/tide.jpg'
  const banner = '**/mock-assets/sample.webp'
  const failImage = route => route.fulfill({ contentType: 'image/jpeg', body: 'broken image' })
  const { promise: firstStillReady, resolve: releaseFirstStill } = Promise.withResolvers()
  await page.route(firstStill, async (route) => {
    await firstStillReady
    await route.continue()
  })
  await page.route(corrupt, failImage)
  await page.route(banner, route =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="200"><rect width="1000" height="200"/></svg>',
    }))

  const bannerResponse = page.waitForResponse(response => response.url().endsWith('/mock-assets/sample.webp'))
  const firstStillRequest = page.waitForRequest(request => request.url().endsWith('/mock-assets/films/dawn.jpg'))
  await home.locator('.lib-pcard[data-film="douban:mock_multi_format"]').click()
  await page.locator('.lib-dt-files').waitFor()
  const section = page.getByRole('region', { name: '剧照', exact: true })
  const track = section.locator('[data-rail-id="stills"]')
  const buttons = track.getByRole('button')
  await firstStillRequest
  const placeholder = track.locator('[data-ui-skeleton]').first()
  await placeholder.waitFor()
  assert.equal(await section.getAttribute('aria-busy'), 'true')
  assert.equal(await buttons.count(), 0)
  const bounds = await placeholder.boundingBox()
  assert.ok(bounds)
  releaseFirstStill()
  await buttons.first().locator('img').waitFor()
  const picture = await buttons.first().boundingBox()
  assert.ok(picture)
  for (const edge of ['x', 'y', 'width', 'height'])
    assert.ok(Math.abs(bounds[edge] - picture[edge]) <= 1, `首张剧照应原位替换骨架：${edge}`)
  await page.unroute(firstStill)
  await section.getByText('4 张', { exact: true }).waitFor()
  await (await bannerResponse).finished()
  await placeholder.waitFor({ state: 'detached' })
  assert.equal(await section.evaluate(el => el.nextElementSibling?.classList.contains('lib-dt-files')), true)
  const dockSelector = '[data-app-task-entry] button'
  const dock = page.locator(dockSelector).filter({ visible: true })
  await dock.last().waitFor()
  await track.evaluate((el, selector) => {
    const { top, bottom } = el.getBoundingClientRect()
    const controls = [...document.querySelectorAll(selector)]
      .filter(control => control.getClientRects().length)
      .map(control => control.getBoundingClientRect())
    const dockTop = Math.min(...controls.map(rect => rect.top))
    const dockBottom = Math.max(...controls.map(rect => rect.bottom))
    el.closest('[data-app-library-scroll]').scrollTop += (top + bottom - dockTop - dockBottom) / 2
  }, dockSelector)
  const box = await track.boundingBox()
  assert.ok(box)
  const controlBoxes = await Promise.all((await dock.all()).map(control => control.boundingBox()))
  assert.equal(controlBoxes.length, touch ? 1 : 2)

  async function checkRail(rail, id, ratio) {
    await expectFades(rail, false, true)
    const metrics = await rail.evaluate((el) => {
      const scroll = el.closest('[data-app-library-scroll]')
      const viewport = scroll.getBoundingClientRect()
      const files = scroll.querySelector('.lib-dt-files').getBoundingClientRect()
      const head = el.parentElement.querySelector('.lib-sec-head')
      const title = head.querySelector('h2').getBoundingClientRect()
      const nav = head.querySelector('.lib-rail-nav')?.getBoundingClientRect()
      const bounds = el.getBoundingClientRect()
      const first = el.firstElementChild
      const art = (first.querySelector('.lib-pcard__art') ?? first).getBoundingClientRect()
      const max = el.scrollWidth - el.clientWidth
      const start = el.scrollLeft
      el.scrollLeft = max / 2
      const cards = [...el.children].map(card => card.getBoundingClientRect())
      const visible = cards.filter(card => card.left < bounds.right && card.right > bounds.left)
      return {
        start,
        max,
        ratio: art.width / art.height,
        fullWidth: Math.abs(bounds.left - viewport.left) <= 1 && Math.abs(bounds.right - viewport.right) <= 1,
        aligned: Math.abs(title.left - files.left) <= 1 && Math.abs(art.left - files.left) <= 1
          && (!nav?.width || (Math.abs(nav.right - files.right) <= 1 && nav.top < title.bottom && nav.bottom > title.top)),
        edges: visible[0].left < files.left && visible.at(-1).right > files.right,
        overflow: [scroll, document.documentElement].some(node => node.scrollWidth > node.clientWidth),
      }
    })
    assert.equal(metrics.start, 0)
    assert.ok(metrics.max > 1 && metrics.fullWidth, `${id} 应铺满影库视口且可滚动`)
    assert.ok(metrics.aligned, `${id} 的标题栏和首卡应与文件列表对齐`)
    assert.ok(Math.abs(metrics.ratio - ratio) < 0.01, `${id} 应保留图片比例`)
    assert.ok(metrics.edges && !metrics.overflow, `${id} 滚动时应在两侧露卡且整页不横向溢出`)
    await expectFades(rail, true, true)
    await capture?.(`library-${id}-${device}-middle`, page)
    await rail.evaluate((el) => {
      el.scrollLeft = 0
    })
    await expectFades(rail, false, true)
  }

  async function swipeToEnd(rail) {
    const box = await rail.boundingBox()
    assert.ok(box)
    const y = box.y + box.height / 2
    const x = box.x + Math.min(305, box.width - 10)
    const travel = x - box.x - 12
    if (touch) {
      const cdp = await page.context().newCDPSession(page)
      for (let swipe = 0; swipe < 4; swipe += 1) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
        for (const part of [0.25, 0.5, 0.75, 1]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - travel * part, y }] })
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
      await cdp.detach()
    }
    else {
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - travel, y, { steps: 8 })
      await page.mouse.up()
    }
    await page.waitForFunction((el) => {
      return el.scrollLeft > 0 && el.scrollWidth - el.clientWidth - el.scrollLeft <= 1
    }, await rail.elementHandle())
    const end = await rail.evaluate((el) => {
      const files = el.closest('[data-app-library-scroll]').querySelector('.lib-dt-files')
      return el.lastElementChild.getBoundingClientRect().right - files.getBoundingClientRect().right
    })
    assert.ok(Math.abs(end) <= 1, '末卡应与文件列表右侧对齐')
    await expectFades(rail, true, false)
  }

  await checkRail(track, 'stills', 2.42)
  const viewer = page.locator('.app-image-preview')
  const coordinates = () => track.evaluate(el => [
    el.closest('[data-app-library-scroll]').scrollTop,
    el.scrollLeft,
  ])
  const pictures = await buttons.locator('img').evaluateAll(images => images.map(img => img.src))
  const shown = viewer.locator('[data-app-image-position]')
  async function expectPicture(index) {
    await page.waitForFunction(({ src, position }) => {
      const lightbox = document.querySelector('.app-image-preview')
      const active = lightbox?.querySelector('.ui-lightbox-image__content')
      return active?.src === src && lightbox?.querySelector('[data-app-image-position]')?.textContent === position
    }, { src: pictures[index], position: `${index + 1}/4` })
  }

  async function verifyEdge(index, edge) {
    const button = buttons.nth(index)
    const bounds = await button.boundingBox()
    assert.ok(bounds)
    assert.ok(bounds.x >= box.x - 1 && bounds.x + bounds.width <= box.x + box.width + 1, `${edge}图须整张可见`)
    if (edge === 'end') {
      for (const control of controlBoxes) {
        assert.ok(control)
        assert.ok(bounds.x + bounds.width <= control.x, '末张剧照应留出全局按钮的宽度')
      }
    }
    const hit = await button.evaluate((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return [
        [left + 8, top + 8],
        [right - 8, top + 8],
        [left + 8, bottom - 8],
        [right - 8, bottom - 8],
      ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)))
    })
    assert.ok(hit, `${edge}图的四角应命中该图`)
    await capture?.(`library-stills-${device}-${edge}`, page)

    const before = await coordinates()
    const x = bounds.x + bounds.width - 8
    const y = bounds.y + bounds.height / 2
    await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
    await expectPicture(index)
    await capture?.(`library-stills-viewer-${device}-${edge}`, page)
    if (edge === 'end') {
      const move = direction => touch
        ? viewer.locator(direction > 0 ? '[data-app-image-next]' : '[data-app-image-previous]').tap()
        : page.keyboard.press(direction > 0 ? 'ArrowRight' : 'ArrowLeft')
      await move(-1)
      await expectPicture(index - 1)
      await move(-1)
      await expectPicture(index - 2)
      await move(1)
      await expectPicture(index - 1)
    }
    if (touch)
      await viewer.getByRole('button', { name: 'Close', exact: true }).tap()
    else
      await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
    assert.deepEqual(await coordinates(), before)
    assert.equal(await button.evaluate(el => el === document.activeElement), true)
    return before
  }

  const first = await verifyEdge(0, 'start')
  assert.equal(first[1], 0)
  await swipeToEnd(track)
  assert.equal(await viewer.count(), 0, '拖动或滑动时不应打开大图')
  const last = await verifyEdge(3, 'end')
  assert.equal(last[0], first[0])

  const related = page.locator('#rail-related')
  await related.scrollIntoViewIfNeeded()
  await capture?.(`library-related-${device}-start`, page)
  await checkRail(related, 'related', 2 / 3)
  await swipeToEnd(related)
  await capture?.(`library-related-${device}-end`, page)
  const open = related.locator('[data-action="open-film"]').last()
  const target = await open.getAttribute('data-film')
  const left = await related.evaluate(el => el.scrollLeft)
  await (touch ? open.tap() : open.click())
  await page.locator(`[data-app-library-detail][data-film="${target}"]`).waitFor()
  await page.goBack()
  await section.getByText('4 张', { exact: true }).waitFor()
  await page.waitForFunction(([stills, related]) => document.querySelector('#rail-stills')?.scrollLeft === stills
    && document.querySelector('#rail-related')?.scrollLeft === related, [last[1], left])

  await page.goto(`${origin}/#/library/film/douban:mock_interstellar`)
  await section.getByText('1 张', { exact: true }).waitFor()
  const poster = page.locator('.lib-dt-poster')
  const synopsis = page.locator('.lib-dt-plot')
  const initialPoster = await poster.boundingBox()
  assert.equal(Boolean(initialPoster), !touch, '桌面显示详情海报，手机隐藏海报')
  const preview = await synopsis.boundingBox()
  await page.getByRole('button', { name: /^展开简介（还有 \d+ 行）$/ }).click()
  await page.locator('.lib-dt-plot.lib-dt-disclosure--moving').waitFor({ state: 'hidden' })
  assert.ok((await synopsis.boundingBox()).height > preview.height, '展开后简介应自然增高')
  assert.deepEqual(await poster.boundingBox(), initialPoster, '展开简介时海报位置和尺寸应保持不变')
  await page.getByRole('button', { name: '收起简介' }).click()
  await page.locator('.lib-dt-plot.lib-dt-disclosure--moving').waitFor({ state: 'hidden' })
  assert.deepEqual(await synopsis.boundingBox(), preview, '收起后简介应恢复原位')
  assert.deepEqual(await poster.boundingBox(), initialPoster, '收起简介时海报位置和尺寸应保持不变')
  const hero = page.locator('[data-app-film-detail]')
  await hero.locator('[data-action="detail-play"]').click({ trial: true })
  await hero.locator('[data-action="locate"]').click({ trial: true })

  assert.equal(await section.locator('.lib-rail-nav').count(), 0)
  await expectFades(track, false, false)
  await track.scrollIntoViewIfNeeded()
  await capture?.(`library-stills-${device}-fit`, page)
  await buttons.first().click()
  await viewer.waitFor()
  assert.equal(await shown.textContent(), '1/1')
  assert.equal(await viewer.locator('[data-app-image-next]').isVisible(), false)
  assert.equal(await viewer.locator('[data-app-image-previous]').isVisible(), false)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })

  if (!touch) {
    await page.reload()
    await section.getByText('1 张', { exact: true }).waitFor()
    const detail = page.locator('[data-app-library-detail]')
    const play = detail.locator('[data-action="play-file"]').first()
    const top = () => detail.locator('[data-app-library-scroll]').evaluate(el => el.scrollTop)
    await play.evaluate(el => el.scrollIntoView({ block: 'center' }))
    const before = await top()
    assert.ok(before > 0)
    await play.click()
    await page.locator('video').first().waitFor()
    await page.mouse.move(40, 30)
    await page.getByRole('button', { name: '返回', exact: true }).click()
    await section.getByText('1 张', { exact: true }).waitFor()
    assert.equal(await top(), before, '播放后返回，剧照加载完成时应恢复文件与版本的位置')
  }

  await page.goto(`${origin}/#/library/film/douban:mock_orbital_chronicle`)
  await page.locator('.lib-dt-files').waitFor()
  assert.equal(await section.count(), 0)

  await page.route(/\/mock-assets\/films\/(?:dawn|orbit|planet4|planet5)\.jpg$/, failImage)
  const finished = page.waitForResponse(response => response.url().endsWith('/mock-assets/sample.png'))
  await page.goto(multi)
  await page.locator('.lib-dt-files').waitFor()
  await (await finished).finished()
  await section.waitFor({ state: 'detached' })
  console.log(`剧照与相关影片 ${device} 通过，首张 ${JSON.stringify(first)} 与末张 ${JSON.stringify(last)} 在关闭画廊后均保持位置。`)
}
