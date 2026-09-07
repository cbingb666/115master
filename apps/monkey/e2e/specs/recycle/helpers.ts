import type { Page } from '@playwright/test'
import { json, MASTER_URL, setupHarness } from '../../support'
import { entries } from '../../support/fixtures/recycle'

export { entries } from '../../support/fixtures/recycle'

export const LIST = /^https:\/\/webapi\.115\.com\/rb(?:\?|$)/
export const SECURITY = /^https:\/\/passportapi\.115\.com\/app\/1\.0\/web\/8\.2\/user\/security_key_status/

export async function boot(page: Page, items = entries()) {
  const requests: URL[] = []
  const api = await setupHarness(page, {
    mocks: api => api.override(LIST, ({ route, url }) => {
      requests.push(url)
      const offset = Number(url.searchParams.get('offset'))
      const limit = Number(url.searchParams.get('limit') ?? 30)
      const sorted = url.searchParams.get('asc') === '1' ? [...items].reverse() : items
      return json(route, {
        state: true,
        count: String(items.length),
        offset,
        page_size: limit,
        order: 'dtime',
        is_asc: Number(url.searchParams.get('asc') ?? 0),
        rb_pass: 1,
        data: sorted.slice(offset, offset + limit),
      })
    }),
  })
  await page.goto(`${MASTER_URL}#/drive/trash`)
  await page.getByRole('list', { name: '回收站列表' }).waitFor()
  return { api, requests, items }
}

export function row(page: Page, name: string) {
  return page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
}
