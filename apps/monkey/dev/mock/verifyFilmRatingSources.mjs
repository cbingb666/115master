import assert from 'node:assert/strict'
import { scanVideoFolder } from './verifyLibrary.mjs'

const ordinary = 'douban:mock_interstellar'
const sameScore = 'douban:mock_orbital_chronicle'
const numbered = 'jav:DEMO-001'

async function readRating(page, title, evidence, capture) {
  const card = page.locator('#rail-all [data-action="open-film"]').and(page.getByRole('button', { name: new RegExp(`${title}，`) }))
  await card.click()
  const info = page.locator('[data-app-film-detail] .lib-dt-info')
  await info.locator('h1').waitFor()
  await capture?.(evidence, page)
  const rating = await info.locator('.lib-dt-rate').allTextContents()
  await page.locator('[data-action="back-home"]').click()
  return rating
}

export async function verifyFilmRatingSources(page, origin, capture) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await scanVideoFolder(page, `${origin}/?filmRatings=1#/library`)
  const scores = {
    douban: await readRating(page, '星际远航', 'rating-douban', capture),
    nfo: await readRating(page, '潮汐来信', 'rating-nfo', capture),
    sameScore: await readRating(page, '环星纪', 'rating-justwatch', capture),
  }

  const storageState = await page.context().storageState({ indexedDB: true })
  const site = storageState.origins.find(site => site.origin === origin)
  site.indexedDB = site.indexedDB.filter(db => db.name !== '115master_cache_v2-dev')
  const rows = site.indexedDB.flatMap(db => db.stores).find(store => store.name === 'records').records.map(row => row.value)
  /** 模拟原始评分和十分制结果分别舍入的旧库，以及没有保存主评分标记的同分旧库。 */
  const jav = rows.find(row => row.mediaKey === numbered)
  jav.primaryRating = 8.3
  jav.ratings = [{ source: 'JavDB', score: 4.2, max: 5 }]
  delete jav.primaryRatingSource
  const ambiguous = rows.find(row => row.mediaKey === sameScore)
  delete ambiguous.primaryRatingSource
  const unrated = rows.find(row => row.mediaKey === ordinary)
  unrated.ratings = []
  delete unrated.primaryRating
  delete unrated.primaryRatingSource

  const context = await page.context().browser().newContext({
    storageState,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const target = await context.newPage()
    await target.emulateMedia({ reducedMotion: 'reduce' })
    await target.goto(`${origin}/#/library`)
    scores.legacyJavDb = await readRating(target, '夜色信号', 'rating-legacy-javdb', capture)
    scores.ambiguous = await readRating(target, '环星纪', 'rating-legacy-ambiguous', capture)
    scores.unrated = await readRating(target, '星际远航', 'rating-unrated', capture)
  }
  finally {
    await context.close()
  }

  assert.deepEqual(scores, {
    douban: ['9.1 分 · 豆瓣'],
    nfo: ['8.6 分 · 示例评分'],
    sameScore: ['8.9 分 · IMDb'],
    legacyJavDb: ['8.3 分 · JavDB'],
    ambiguous: ['8.9 分'],
    unrated: [],
  })
}
