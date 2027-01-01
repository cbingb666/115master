import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { scanVideoFolder } from './verifyLibrary.mjs'

const liveSample = process.env.LIBREDMM_PUBLIC_SAMPLE
const code = liveSample ? 'YJNS-002' : 'DEMO-001'
const key = `jav:${code}`
const endpoint = `/mock-film-refresh/www.libredmm.com/api/v1/movies/${code}`
const productId = liveSample ? 'yjns00002' : 'demo00001'
const images = `https://pics.dmm.co.jp/digital/video/${productId}`

const fixture = {
  code,
  base_code: code,
  source: 'fanza',
  work_anchor: '456',
  title: '数字版演示影片',
  description: '数字版资料演示',
  products: [{ content_id: productId, service: 'digital', floor: 'videoa', preferred: true, release_date: '2025-07-01' }],
  other_works: [],
  cover: { thumb_url: `${images}/demo00001ps.jpg` },
  sample_images: [`${images}/demo00001jp-1.jpg`],
  actresses: [{ name: '数字版演员' }],
  directors: [{ name: '数字版导演' }],
  makers: [{ name: '数字版片商' }],
  labels: [{ name: '数字版厂牌' }],
  series: [{ name: '数字版系列' }],
  genres: [{ name: '数字版题材' }],
  runtime_minutes: 91,
}

async function selectSources(page, ids) {
  await page.getByRole('button', { name: '偏好设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '偏好设置', exact: true })
  await settings.getByRole('navigation').getByRole('button', { name: '影库', exact: true }).click()
  await settings.locator('[data-action="pref-goto-sources"]').click()
  await settings.locator('[data-pref-link="library/sources/jav_code"]').click()
  const panel = settings.locator('[data-source-panel="jav_code"]')
  for (const id of ['JavDB', 'JavBus', 'AVBase', 'LibreDMM']) {
    const row = panel.locator(`[data-source-id="${id}"]`)
    const enabled = await row.getAttribute('data-source-active') === 'true'
    if (enabled !== ids.includes(id))
      await row.getByRole('switch').click()
  }
  const active = await panel.locator('[data-source-active="true"]').evaluateAll(rows => rows.map(row => row.dataset.sourceId))
  assert.deepEqual(new Set(active), new Set(ids))
  if (liveSample) {
    await settings.getByRole('button', { name: '返回影片来源', exact: true }).click()
    const nfo = settings.locator('#pref-source-nfo')
    if (await nfo.getAttribute('aria-checked') === 'true')
      await nfo.click()
    for (const category of ['movie', 'tv_episode', 'anime']) {
      await settings.locator(`[data-pref-link="library/sources/${category}"]`).click()
      const online = settings.locator(`[data-source-panel="${category}"] [data-source-active="true"]`)
      while (await online.count())
        await online.first().getByRole('switch').click()
      await settings.getByRole('button', { name: '返回影片来源', exact: true }).click()
    }
  }
  await settings.getByRole('button', { name: '关闭偏好设置', exact: true }).click()
  await settings.waitFor({ state: 'hidden' })
}

function databaseRecord(page, change) {
  return page.evaluate(async ({ mediaKey, change }) => {
    const info = (await indexedDB.databases()).find(db => db.name.startsWith('115master_media_library_'))
    const read = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const db = await read(indexedDB.open(info.name))
    try {
      const tx = db.transaction('records', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('records')
      const record = await read(store.get(mediaKey))
      if (change) {
        const completion = new Promise((resolve, reject) => {
          tx.oncomplete = resolve
          tx.onerror = () => reject(tx.error)
        })
        await read(store.put({ ...record, ...change }))
        await completion
      }
      return record
    }
    finally {
      db.close()
    }
  }, { mediaKey: key, change })
}

function removeCachedWork(page) {
  return page.evaluate(async (code) => {
    const dbInfo = (await indexedDB.databases()).find(db => db.name.startsWith('115master_cache_v2'))
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbInfo.name)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('data', 'readwrite')
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
        tx.objectStore('data').delete(['libredmm-work-v1', code])
      })
    }
    finally {
      db.close()
    }
  }, code)
}

async function showSources(page, capture) {
  await page.getByRole('button', { name: '更多选项', exact: true }).click()
  await page.getByRole('button', { name: '资料来源', exact: true }).click()
  const sources = page.getByRole('dialog', { name: '资料来源' })
  await sources.getByText('LibreDMM', { exact: true }).waitFor()
  const link = sources.locator(`a[href="https://www.libredmm.com/movies/${code}"]`)
  assert.ok(await link.count())
  await capture?.('libredmm-provenance')
  await page.keyboard.press('Escape')
}

async function retryOne(page) {
  await page.getByRole('link', { name: /项待处理，查看匹配记录/ }).click()
  await page.getByRole('heading', { name: '匹配记录', exact: true }).waitFor()
  const row = page.locator('[data-ml-audit-row]').filter({ hasText: code })
  await row.locator('..').getByRole('button', { name: '匹配此影片', exact: true }).click()
}

export async function verifyLibreDmm(page, origin, capture) {
  const context = page.context()
  const movie = liveSample ? JSON.parse(await readFile(liveSample, 'utf8')).movie : fixture
  const artwork = await readFile(new URL('./public/mock-assets/films/planet5.jpg', import.meta.url))
  const requests = []
  const artworkRequests = new Set()
  let mode = 'unrated'
  const held = Promise.withResolvers()
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (/^\/mock-film-refresh\/(?:pics\.dmm\.co\.jp|awsimgsrc\.dmm\.co\.jp)\//.test(url.pathname)) {
      artworkRequests.add(url.pathname)
      await route.fulfill({ contentType: 'image/jpeg', body: artwork })
      return
    }
    if (url.origin !== origin) {
      await route.abort()
      return
    }
    if (url.pathname.startsWith('/mock-film-refresh/') && url.pathname !== endpoint) {
      await route.fulfill({ status: 404 })
      return
    }
    if (url.pathname !== endpoint) {
      await route.continue()
      return
    }
    requests.push({ at: Date.now(), mode })
    if (mode === 'hold') {
      held.resolve(route)
      return
    }
    if (mode === 'rate-limited') {
      await route.fulfill({ status: 429, headers: { 'retry-after': '120' } })
      return
    }
    const changes = mode === 'rated' ? { review: { average: 4.68, count: 26 } } : {}
    await route.fulfill({ json: { movie: { ...movie, ...changes } } })
  })
  const variant = liveSample ? 'public' : 'cold'
  const base = `${origin}/?libreDmm=${variant}&filmRefetch=1&recent=library`
  await page.goto(`${base}#/library`)
  await selectSources(page, ['LibreDMM'])
  console.log(`启用 LibreDMM 后的入口 ${page.url()}`)
  await capture?.('libredmm-enabled')
  if (liveSample) {
    const onboarding = page.locator('[data-app-library-onboarding]')
    await onboarding.locator('[data-app-lib-onb-scope-choice] input[value="folders"]').click()
    await onboarding.locator('[data-ml-folder-checkbox="100"]').click()
    await onboarding.locator('[data-action="onb-enable"]').click()
    await onboarding.waitFor({ state: 'detached' })
  }
  else {
    await scanVideoFolder(page, `${base}#/library`)
  }
  assert.equal(requests.length, 0)
  assert.equal(await databaseRecord(page), undefined)
  await retryOne(page)
  const card = page.locator(`#rail-all .lib-pcard[data-film="${key}"]`)
  await card.waitFor()
  await page.getByRole('button', { name: '关闭面板', exact: true }).click()
  await page.locator('[data-media-library-panel]').waitFor({ state: 'hidden' })
  await card.locator('[data-action="open-film"]').click()
  const detail = page.locator(`[data-app-library-detail][data-film="${key}"]`)
  await detail.getByRole('heading', { name: movie.title, exact: true }).waitFor()
  assert.equal(await detail.locator('.lib-dt-rate').count(), 0)
  const saved = await databaseRecord(page)
  assert.equal(saved.libreDmm.productId, productId)
  assert.deepEqual(saved.ratings, [])
  assert.equal(saved.title, movie.title)
  if (saved.publisher && !liveSample)
    await detail.getByText(saved.publisher, { exact: true }).waitFor()
  await showSources(page, capture)
  if (!liveSample) {
    assert.equal(saved.backdrop, undefined)
    assert.equal(saved.poster.source, 'LibreDMM')
    assert.equal(saved.stills[0].source, 'LibreDMM')
    await detail.locator('.lib-dt-poster img.is-loaded').waitFor()
    assert.ok([...artworkRequests].some(path => path.endsWith('/demo00001ps.jpg')))
    await detail.locator('#rail-stills img').first().waitFor()
    await capture?.('libredmm-artwork')
  }
  await page.reload()
  await detail.getByRole('heading', { name: movie.title, exact: true }).waitFor()
  assert.equal(requests.length, 1)
  await capture?.('libredmm-unrated-reopened')
  if (liveSample) {
    console.log(`已回放公开返回 ${code}，产品 ${productId}，无评分建档并读回。`)
    return
  }

  const refresh = async () => {
    await page.getByRole('button', { name: '更多选项', exact: true }).click()
    await page.locator('[data-action="refresh-film"]').click()
  }

  mode = 'rated'
  await refresh()
  await detail.getByText('9.4 分 · FANZA · 26 条评价', { exact: true }).waitFor()
  assert.equal(requests.length, 2)
  assert.ok(requests[1].at - requests[0].at >= 5_000)
  assert.deepEqual((await databaseRecord(page)).ratings.map(({ source, score, max, votes }) => ({ source, score, max, votes })), [{ source: 'FANZA', score: 4.68, max: 5, votes: 26 }])
  await showSources(page)
  await capture?.('libredmm-r005')

  await databaseRecord(page, {
    libreDmm: undefined,
    ratings: [{ source: 'JavDB', score: 4.1, max: 5, votes: 91 }],
    primaryRating: 8.2,
    primaryRatingSource: 'JavDB',
    poster: undefined,
    actors: [],
    actorNames: [],
    fieldSources: [{ id: 'JavDB', fields: ['title', 'primaryRating'] }],
  })
  await removeCachedWork(page)
  mode = 'hold'
  const other = await context.newPage()
  await Promise.all([page.reload(), other.goto(page.url())])
  await page.waitForFunction(async () => (await navigator.locks.query()).pending.some(lock => lock.name === '115master:libredmm:lookup'))
  const inFlight = await held.promise
  assert.equal(requests.length, 3)
  await inFlight.fulfill({ json: { movie: { ...movie, review: { average: 4.68, count: 26 } } } })
  await detail.getByText('8.2 分 · JavDB · 91 条评价', { exact: true }).waitFor()
  await detail.getByText('数字版演员', { exact: true }).first().waitFor()
  assert.equal(requests.length, 3, '跨标签页合并同号网络请求并保留 JavDB 评分')
  assert.ok(requests[2].at - requests[1].at >= 5_000)
  assert.deepEqual((await databaseRecord(page)).ratings, [{ source: 'JavDB', score: 4.1, max: 5, votes: 91 }])
  await capture?.('libredmm-preserve-javdb')
  await other.close()

  mode = 'rate-limited'
  await refresh()
  const failures = page.locator('[data-ui-toast]:not([data-ui-toast-phase="leaving"])')
    .filter({ has: page.getByText('重新获取数据失败', { exact: true }) })
  await failures.waitFor()
  const initialToastId = await failures.getAttribute('data-ui-toast-id')
  assert.equal(requests.length, 4)
  await failures.getByRole('button', { name: '重试', exact: true }).click()
  await failures.and(page.locator(`[data-ui-toast-id]:not([data-ui-toast-id="${initialToastId}"])`)).waitFor()
  assert.equal(requests.length, 4)
  assert.ok(requests[3].at - requests[2].at >= 5_000)
  await detail.getByRole('heading', { name: movie.title, exact: true }).waitFor()
  await capture?.('libredmm-cooldown-preserve')
  console.log(JSON.stringify(requests))
}
