import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const { origin } = new URL(process.argv[2])
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const base = `/@fs${fileURLToPath(new URL('../', import.meta.url))}`
const fixtures = new URL('../../../utils/clipper/__tests__/fixtures/timeline/', import.meta.url)
const assets = new URL('../../../../dev/mock/public/mock-assets/', import.meta.url)
const master = '#EXTM3U\n#EXT-X-STREAM-INF:NAME="HD"\nvideo.m3u8\n'
const largeRows = ['a', 'b', 'c', 'd', 'e', 'large-master', 'large-playlist']

function padded(text, size) {
  return `${text.trimEnd()}\n#${'x'.repeat(size)}\n`
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined })
try {
  console.log(browser.version())
  const page = await browser.newPage()
  const requests = []
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin)
      return route.abort()
    if (!url.pathname.startsWith('/samples/'))
      return route.continue()

    const [, , kind, file] = url.pathname.split('/')
    const single = largeRows.includes(kind) || kind === 'single' || kind === 'length-only' || kind === 'prefetch'
    const range = route.request().headers().range
    requests.push({ kind, file, range })
    if (file === 'master')
      return route.fulfill({ body: kind === 'large-master' ? padded(master, 150_000) : master })
    if (file === 'video.m3u8') {
      const path = single ? new URL('liquid-spectrum-360p.m3u8', assets) : new URL(file, fixtures)
      const text = await readFile(path, 'utf8')
      const size = kind === 'large-playlist' ? 574_000 : 499_000
      return route.fulfill({ body: largeRows.includes(kind) ? padded(text, size) : text })
    }
    if (kind === 'forbidden')
      return route.fulfill({ status: 403, body: 'Forbidden' })
    if (kind === 'full')
      return route.fulfill({ body: Buffer.alloc(8 * 1024 * 1024) })
    if (kind === 'shift')
      return route.fulfill({ status: 206, headers: { 'Content-Range': 'bytes 17-26/27' }, body: '0123456789' })
    if (kind === 'broken-start' && file === 'segment-00.mpegts')
      return route.fulfill({ status: 503, body: 'Unavailable' })
    if (kind === 'partial' && file === 'segment-01.mpegts')
      return route.fulfill({ status: 503, body: 'Unavailable' })
    assert.match(file, /^(?:segment-0[0-2]|liquid-spectrum-360p-0)\.mpegts$/)
    let body = await readFile(new URL(file, single ? assets : fixtures))
    if (kind === 'prefetch') {
      /** 填充 TS 空包，让 4 秒帧落在第一块末尾，解码完成时第二块还在预读。 */
      const packet = Buffer.alloc(188, 0xFF)
      packet.set([0x47, 0x1F, 0xFF, 0x10])
      body = Buffer.concat([Buffer.alloc(188 * 475, packet), body])
    }
    const [, a, b] = range.match(/^bytes=(\d+)-(\d+)$/)
    const end = Math.min(Number(b), body.length - 1)
    if (kind === 'prefetch' && Number(a) > 0)
      await new Promise(resolve => setTimeout(resolve, 100))
    return route.fulfill({
      status: 206,
      headers: kind === 'length-only'
        ? { 'Content-Length': String(end - Number(a) + 1) }
        : { 'Content-Range': `bytes ${a}-${end}/${body.length}` },
      body: body.subarray(Number(a), end + 1),
    })
  })
  await page.goto(origin)
  for (const kind of ['large', 'multi', 'prefetch', 'single', 'length-only', 'partial', 'broken-start', 'full', 'shift', 'forbidden', 'revoke']) {
    requests.length = 0
    const rows = kind === 'large' ? largeRows : [kind]
    const results = await page.evaluate(async ({ base, rows }) => {
      const { createGalleryScheduler } = await import(`${base}index.ts`)
      const progress = new Map(rows.map(id => [id, []]))
      const completed = new Map()
      return new Promise((resolve) => {
        const scheduler = createGalleryScheduler({
          sourceUrl: id => `${location.origin}/samples/${id}/master`,
          update(id, state) {
            if (!state)
              return
            const counts = progress.get(id)
            const count = state.items.length
            if (count && count !== counts.at(-1))
              counts.push(count)
            if (state.status === 'loading' && !(id === 'revoke' && count))
              return
            completed.set(id, { times: state.items.map(item => item.time), counts, status: state.status })
            if (completed.size === rows.length) {
              scheduler.dispose()
              resolve(Object.fromEntries(completed))
            }
          },
        })
        scheduler.viewport({
          scope: 'test',
          rows: rows.map(id => ({ id, version: '1', hasCover: false, pickCode: id })),
          height: 400 * rows.length,
          paused: false,
          scrolling: false,
        })
      })
    }, { base, rows })
    console.log(JSON.stringify({ kind, results, requests }))
    if (kind === 'large') {
      for (const id of rows)
        assert.deepEqual(results[id], { status: 'done', times: [1.6, 2.8, 4, 5.2, 6.4], counts: [1, 2, 3, 4, 5] }, id)
      continue
    }
    const result = results[kind]
    if (kind === 'multi' || kind === 'single' || kind === 'length-only' || kind === 'prefetch') {
      assert.deepEqual(result.counts, [1, 2, 3, 4, 5])
      assert.deepEqual(result.times, kind === 'multi' ? [1.2, 2, 2.9, 3.8, 4.6] : [1.6, 2.8, 4, 5.2, 6.4])
      if (kind === 'prefetch')
        assert.equal(requests.filter(request => request.range === 'bytes=0-385023').length, 1)
      else
        assert.equal(requests.length, kind === 'multi' ? 5 : 4)
      if (kind === 'length-only')
        assert.deepEqual(requests.slice(2).map(request => request.range), ['bytes=0-385023', 'bytes=385024-770047'])
    }
    else if (kind === 'partial') {
      assert.equal(result.status, 'failed')
      assert.deepEqual(result.times, [1.2, 4.6])
      assert.equal(requests.length, 5)
    }
    else if (kind === 'broken-start') {
      assert.deepEqual(result.times, [2, 3.8])
      assert.equal(requests.length, 5)
    }
    else if (kind === 'revoke') {
      assert.deepEqual(result.times, [1.2])
      assert.equal(requests.length, 3)
    }
    else {
      if (kind === 'forbidden')
        assert.equal(result.status, 'unavailable')
      assert.deepEqual(result.times, [])
      assert.equal(requests.length, 3)
    }
  }
}
finally {
  await browser.close()
}
