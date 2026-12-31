import assert from 'node:assert/strict'
import process from 'node:process'
import { scanVideoFolder } from './verifyLibrary.mjs'

const name = '月森澪'
const alias = '水城零'
const numbered = suffix => `jav:DEMO-00${suffix}`

async function search(page, query, expected) {
  await page.getByRole('searchbox', { name: '搜索影库' }).fill(query)
  await page.waitForURL(url => new URLSearchParams(url.hash.split('?')[1]).get('q') === query)
  const selector = '[data-app-lib-result-grid] .lib-pcard[data-film]'
  const sorted = expected.map(numbered).sort()
  await page.waitForFunction(({ selector, sorted }) => {
    const cards = [...document.querySelectorAll(selector)].map(node => node.dataset.film).sort()
    return JSON.stringify(cards) === JSON.stringify(sorted)
  }, { selector, sorted })
  assert.deepEqual(await page.locator(selector).evaluateAll(nodes => nodes.map(node => node.dataset.film).sort()), sorted, query)
  process.stdout.write(`${query} → ${sorted.join(', ')}\n`)
}

export async function verifyActorAliases(page, origin, capture) {
  const entry = `${origin}/?actorAliases=1#/library`
  await scanVideoFolder(page, entry)
  await search(page, name, [1, 2])
  await capture?.('actor-alias-main', page)
  await search(page, alias, [1, 2])
  await capture?.('actor-alias-alternate', page)
  await search(page, `${alias} DEMO-001`, [1])

  await search(page, '雪原千景', [3, 4])
  await search(page, '冬丘千景', [5])
  await capture?.('actor-alias-homonym', page)
  await search(page, '无照片演员', [4])
  await search(page, '共用头像甲', [5])
  await search(page, '共用头像乙', [6])
  await capture?.('actor-alias-placeholder', page)

  const storageState = await page.context().storageState({ indexedDB: true })
  const site = storageState.origins.find(site => site.origin === origin)
  const records = site.indexedDB.flatMap(db => db.stores).find(store => store.name === 'records').records
  const legacy = records.find(row => row.value.mediaKey === numbered(2)).value
  assert.deepEqual(legacy.actorNames, [alias])
  delete legacy.actors

  const context = await page.context().browser().newContext({ storageState, viewport: { width: 1280, height: 900 } })
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const restored = await context.newPage()
    await restored.goto(entry)
    await restored.locator('[data-app-lib-hero]').waitFor()
    await search(restored, name, [1, 2])
    await search(restored, alias, [1, 2])
    await capture?.('actor-alias-legacy', restored)
  }
  finally {
    await context.close()
  }
}
