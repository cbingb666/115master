import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'

const { chromium } = createRequire(new URL('../../apps/monkey/package.json', import.meta.url))('playwright')
const [origin = 'http://127.0.0.1:5262', sizes = '100000,300000,500000', samples = '20'] = process.argv.slice(2)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)

/** 从当前用户升级前的 v3 库启动，分批写入，避免在 JS 堆中保存几十万份影片。 */
async function seed(size) {
  const { namespace, bindings, matched: initialMatched, failed } = await window.__guiBench.seedApp({ size: 1, pending: 0, failed: 1000 })
  const request = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const open = indexedDB.open(`115master_media_library_${namespace}`, 3)
  open.onupgradeneeded = () => {
    const store = open.transaction.objectStore('bindings')
    for (const [name, fields] of Object.entries({
      presenceStatus: ['presence', 'status'],
      sourcePresenceStatus: ['sourceId', 'presence', 'status'],
      pendingRetry: ['presence', 'sourceId', '_pendingRetryFlag'],
      recentSource: ['sourceId', 'status', 'presence', 'scrapedAtMs', 'mediaKey'],
      sourcePresenceScraped: ['sourceId', 'presence', 'scrapedAtMs'],
      sourcePresenceStatusScraped: ['sourceId', 'presence', 'status', 'scrapedAtMs'],
    })) store.createIndex(name, fields)
  }
  const db = await request(open)
  const [base] = await request(db.transaction('bindings').objectStore('bindings').getAll(null, 1))
  const record = await request(db.transaction('records').objectStore('records').get(base.mediaKey))
  const newest = Date.now()
  for (let start = bindings; start < size; start += 1000) {
    const tx = db.transaction(['bindings', 'records'], 'readwrite')
    for (let i = start; i < Math.min(size, start + 1000); i++) {
      const title = `合成影片${i}`
      const matched = i % 4 !== 0
      const mediaKey = matched ? `douban:audit-${i}` : undefined
      const scrapedAtMs = newest - (size - i)
      tx.objectStore('bindings').add({
        ...base,
        fileUid: base.fileUid.replace(/800000000$/, String(800000000 + i)),
        fileSnapshot: { ...base.fileSnapshot, name: `${title}.mkv` },
        status: matched ? 'matched' : 'unmatched',
        mediaKey,
        scrapedAtMs,
      })
      if (matched)
        tx.objectStore('records').add({ ...record, mediaKey, title, scrapedAtMs, dedupeQueryKey: title })
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
  }
  db.close()
  return { initialMatched, failed, unmatched: Math.floor((size - 1) / 4) - Math.floor((bindings - 1) / 4) }
}

/** 用真实点击事件起算，核对前六行和分类计数。用 Chromium Element Timing 记录首行文件名的实际绘制。 */
function installProbe() {
  window.commits = []
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === 'bindings' && args[0].status === 'matched') {
      const { fileUid, fileSnapshot, scrapedAtMs } = args[0]
      const id = Number(fileUid.split('::').at(-1))
      this.transaction.addEventListener('complete', () => window.commits.push({ id, name: fileSnapshot.name, scrapedAtMs }))
    }
    return put.apply(this, args)
  }
  const open = IDBFactory.prototype.open
  IDBFactory.prototype.open = function (...args) {
    const req = open.apply(this, args)
    if (args[0].startsWith('115master_media_library_')) {
      let start
      req.addEventListener('upgradeneeded', () => {
        start = performance.now()
      })
      req.addEventListener('success', () => {
        if (start)
          window.migration = performance.now() - start
      })
    }
    return req
  }
  window.probe = ({ size, scenario, status, fixture }) => new Promise((resolve) => {
    const begin = performance.now()
    const initial = window.commits.length
    const expected = []
    for (let i = size - 1; expected.length < 6; i--) {
      if (status === 'failed')
        expected.push(800000000 + fixture.initialMatched + expected.length)
      else if (status === 'all' || (status === 'matched') === (i % 4 !== 0))
        expected.push(800000000 + i)
    }
    const { unmatched } = fixture
    const count = key => Number(document.querySelector(`[data-ml-audit-count="${key}"]`)?.textContent)
    const paints = new Map()
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.renderTime >= begin)
          paints.set(entry.identifier, entry.renderTime)
      }
    })
    observer.observe({ type: 'element' })
    const marker = new MutationObserver(() => {
      const first = document.querySelector('[data-ml-audit-row]')
      first?.firstElementChild.setAttribute('elementtiming', first.dataset.mlAuditRow)
    })
    marker.observe(document.body, { childList: true, subtree: true })
    let rowsMs, countsMs, counted
    function inspect() {
      const elapsed = Math.round(performance.now() - begin)
      const rows = document.querySelectorAll('[data-ml-audit-row]')
      const failed = count('failed')
      const completed = fixture.failed - failed
      const current = scenario === 'background'
        ? window.commits.slice(0, completed)
            .sort((a, b) => b.scrapedAtMs - a.scrapedAtMs || a.name.localeCompare(b.name))
            .map(item => item.id)
            .concat(expected)
            .slice(0, 6)
        : expected
      const correct = rows.length === 200 && current.every((id, i) => {
        const row = rows[i]
        return Number(row.dataset.mlAuditRow) === id && row.offsetHeight > 0 && row.getBoundingClientRect().top < innerHeight
      })
      const painted = paints.get(String(current[0]))
      if (correct && painted && (scenario !== 'background' || completed >= initial))
        rowsMs ??= Math.ceil(painted - begin)
      const accurate = count('all') === size && count('unmatched') === unmatched
        && count('matched') === size - unmatched - failed
        && (scenario === 'background' ? failed <= fixture.failed - initial && failed >= fixture.failed - window.commits.length : failed === fixture.failed)
      if (accurate && counted)
        countsMs ??= elapsed
      counted = accurate
      if ((rowsMs && countsMs) || elapsed > 15000) {
        marker.disconnect()
        observer.disconnect()
        resolve({ scenario, status, rowsMs, countsMs, commits: window.commits.length - initial, failed, unmatched: count('unmatched'), first: rows[0]?.dataset.mlAuditRow })
      }
      else {
        requestAnimationFrame(inspect)
      }
    }
    requestAnimationFrame(inspect)
  })
}

function p95(samples, key) {
  const values = samples.map(s => s[key] ?? Infinity).sort((a, b) => a - b)
  return values[Math.ceil(0.95 * values.length) - 1]
}

assert(Number.isInteger(Number(samples)) && Number(samples) > 0)
await mkdir('output/playwright', { recursive: true })
for (const size of sizes.split(',').map(Number)) {
  assert(Number.isInteger(size) && size >= 2000, '各分类需有足够数据填满 200 行')
  const dir = await mkdtemp(resolve('output/playwright/audit-'))
  const context = await chromium.launchPersistentContext(dir, { viewport: { width: 1366, height: 900 } })
  try {
    console.log(JSON.stringify({ cpu: cpus()[0].model, chromium: context.browser().version(), samples }))
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const page = await context.newPage()
    page.on('pageerror', (error) => {
      console.error(error.message)
      process.exitCode = 1
    })
    page.setDefaultTimeout(90000)
    await page.goto(`${origin}/bench.html`)
    const fixture = await page.evaluate(seed, size)
    console.log(JSON.stringify({ size, seeded: true }))
    await page.addInitScript(installProbe)
    const results = new Map()
    const measure = async (scenario, status = 'all') => {
      const labels = { matched: '已匹配', unmatched: '未匹配', failed: '失败' }
      const button = status === 'all' ? '[data-ml-results-btn]' : `[data-ml-audit-tabs] input[aria-label="${labels[status]}"]`
      const target = page.locator(button)
      await target.evaluate((element, args) => {
        window.result = undefined
        element.addEventListener('click', () => {
          window.result = window.probe(args)
        }, { capture: true, once: true })
      }, { size, scenario, status, fixture })
      await target.click({ force: status !== 'all' })
      const stats = await page.evaluate(() => window.result)
      if (!results.has(scenario))
        results.set(scenario, [])
      results.get(scenario).push(stats)
      console.log(JSON.stringify({ size, ...stats }))
      if (!stats.rowsMs || !stats.countsMs)
        process.exitCode = 1
    }
    const back = () => page.locator('[data-ml-back-btn]').click()
    for (let i = 0; i < Number(samples); i++) {
      if (i)
        await page.reload()
      else
        await page.goto(`${origin}/#/drive/0`)
      await page.locator('[aria-label^="影库"]').first().click()
      await page.locator('[data-ml-results-btn]').waitFor()
      if (!i)
        console.log(JSON.stringify({ size, migrationMs: await page.evaluate(() => window.migration ?? 0) }))
      await measure('cold')
    }
    for (let i = 0; i < Number(samples); i++) {
      await back()
      await measure('repeat')
      for (const status of ['unmatched', 'matched', 'failed']) await measure('switch', status)
    }
    await page.locator('[data-ml-retry-failed]').click()
    await page.waitForFunction(() => window.commits.length >= 6)
    const before = await page.evaluate(() => window.commits.length)
    for (let i = 0; i < Number(samples); i++) {
      await back()
      await measure('background')
    }
    const committed = await page.evaluate(() => window.commits.length) - before
    assert(committed > 0 && committed + before < fixture.failed, '测量期间须持续有后台刮削')
    for (const [scenario, trials] of results) {
      const rowsP95 = p95(trials, 'rowsMs')
      const countsP95 = p95(trials, 'countsMs')
      console.log(JSON.stringify({ size, scenario, samples: trials.length, rowsP95, countsP95, committed }))
      if (rowsP95 > 1000)
        process.exitCode = 1
    }
    await page.screenshot({ path: `output/playwright/audit-${size}.png` })
  }
  finally {
    await context.close()
    await rm(dir, { recursive: true })
  }
}
