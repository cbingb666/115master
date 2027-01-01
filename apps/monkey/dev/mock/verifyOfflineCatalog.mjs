import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { scanVideoFolder } from './verifyLibrary.mjs'

function table(name, columns, rows = []) {
  return [`COPY public.derived_${name} (${columns}) FROM stdin;`, ...rows, '\\.'].join('\n')
}

const sample = [
  table('video', 'content_id, service_code, dvd_id, title_ja, title_en, comment_ja, comment_en, runtime_mins, release_date, maker_id, series_id, jacket_full_url', ['demo1\tdigital\tDEMO-001\t离线演示影片\t\t\t\t100\t2025-01-01\t1\t2\t']),
  ...['maker', 'category', 'series'].map(name => table(name, 'id, name_ja, name_en')),
  ...['actress', 'director'].map(name => table(name, 'id, name_kanji, name_romaji')),
  ...['actress', 'category', 'director'].map(name => table(`video_${name}`, `content_id, ${name}_id${name === 'actress' ? ', ordinality' : ''}`)),
].join('\n')

export async function verifyOfflineCatalog(page, origin, capture) {
  const remote = []
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/mock-film-refresh/')) {
      remote.push(url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const settings = page.getByRole('dialog', { name: '偏好设置' })
  async function open() {
    await page.goto(`${origin}/`)
    await page.getByRole('button', { name: '偏好设置', exact: true }).click()
    await settings.getByRole('navigation').getByRole('button', { name: '影库', exact: true }).click()
    await settings.locator('[data-action="pref-goto-sources"]').click()
    await settings.getByText('离线资料库', { exact: true }).click()
  }
  const upload = raw => settings.locator('input[type="file"]').setInputFiles({
    name: 'sample-2026-11-01.sql.gz',
    mimeType: 'application/gzip',
    buffer: gzipSync(raw),
  })
  await open()
  await upload(sample)
  await settings.getByText('1 条记录').waitFor()
  await capture?.('offline-installed')
  await open()
  await settings.getByText('1 条记录').waitFor()
  await upload('bad')
  await settings.getByText('数据表缺失或不完整').waitFor()
  await scanVideoFolder(page, `${origin}/?offlineCatalog=1#/library`)
  const card = page.locator('#rail-all .lib-pcard[data-film="jav:DEMO-001"]')
  await card.locator('[data-action="open-film"]').click()
  const detail = page.locator('[data-app-library-detail][data-film="jav:DEMO-001"]')
  await detail.getByRole('heading', { name: '离线演示影片', exact: true }).waitFor()
  await capture?.('offline-matched')
  assert.deepEqual(remote, [])
  await open()
  await settings.getByRole('switch').click()
  await settings.locator('[role=switch][aria-checked=false]').waitFor()
  await settings.getByRole('button', { name: '删除', exact: true }).click()
  await settings.getByRole('button', { name: '确认删除' }).click()
  await settings.getByText('未安装', { exact: true }).waitFor()
}
