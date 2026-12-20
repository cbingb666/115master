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
const preparation = Buffer.byteLength(master) + (await readFile(new URL('video.m3u8', fixtures))).length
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
    const single = kind === 'single' || kind === 'length-only'
    const range = route.request().headers().range
    requests.push({ kind, file, range })
    if (file === 'master')
      return route.fulfill({ body: master })
    if (file === 'video.m3u8') {
      const path = single ? new URL('liquid-spectrum-360p.m3u8', assets) : new URL(file, fixtures)
      return route.fulfill({ body: await readFile(path) })
    }
    if (kind === 'full')
      return route.fulfill({ body: Buffer.alloc(8 * 1024 * 1024) })
    if (kind === 'shift')
      return route.fulfill({ status: 206, headers: { 'Content-Range': 'bytes 17-26/27' }, body: '0123456789' })
    if (kind === 'broken-start' && file === 'segment-00.mpegts')
      return route.fulfill({ status: 503, body: 'Unavailable' })
    if (kind === 'partial' && file === 'segment-01.mpegts')
      return route.fulfill({ status: 503, body: 'Unavailable' })
    assert.match(file, /^(?:segment-0[0-2]|liquid-spectrum-360p-0)\.mpegts$/)
    const body = await readFile(new URL(file, single ? assets : fixtures))
    const [, a, b] = range.match(/^bytes=(\d+)-(\d+)$/)
    const end = Math.min(Number(b), body.length - 1)
    return route.fulfill({
      status: 206,
      headers: kind === 'length-only'
        ? { 'Content-Length': String(end - Number(a) + 1) }
        : { 'Content-Range': `bytes ${a}-${end}/${body.length}` },
      body: body.subarray(Number(a), end + 1),
    })
  })
  await page.goto(origin)
  for (const kind of ['multi', 'single', 'length-only', 'partial', 'broken-start', 'full', 'shift', 'revoke']) {
    const result = await page.evaluate(async ({ base, kind }) => {
      const { createGalleryScheduler } = await import(`${base}index.ts`)
      const counts = []
      return new Promise((resolve) => {
        const scheduler = createGalleryScheduler({
          sourceUrl: id => `${location.origin}/samples/${id}/master`,
          update(_id, state) {
            if (!state)
              return
            const count = state.items.length
            if (count && count !== counts.at(-1))
              counts.push(count)
            if (state.status === 'loading' && !(kind === 'revoke' && count))
              return
            const { first, extra } = scheduler.budget()
            scheduler.clear()
            resolve({ times: state.items.map(item => item.time), counts, status: state.status, first, extra })
          },
        })
        scheduler.viewport({
          scope: 'test',
          rows: [{ id: 'video', version: '1', hasCover: false, pickCode: kind }],
          top: 0,
          height: 400,
          paused: false,
          scrolled: false,
        })
      })
    }, { base, kind })
    console.log(JSON.stringify({ kind, result, requests }))
    assert.equal(result.first.reserved + result.extra.reserved, 0)
    if (kind === 'multi' || kind === 'single' || kind === 'length-only') {
      assert.deepEqual(result.counts, [1, 2, 3, 4, 5])
      assert.deepEqual(result.times, kind === 'multi' ? [1.2, 2, 2.9, 3.8, 4.6] : [1.6, 2.8, 4, 5.2, 6.4])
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
      assert.deepEqual(result.times, [])
      assert.equal(result.first.received + result.extra.received, preparation)
      assert.equal(requests.length, 3)
    }
    requests.length = 0
  }
}
finally {
  await browser.close()
}
