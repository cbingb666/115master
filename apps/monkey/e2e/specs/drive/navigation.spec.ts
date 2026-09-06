import { expect, test } from '@playwright/test'
import { dirs, FILES_RE, filesRes, json, SHORTCUTS_RE } from '../../support'
import { boot, menu, record, row, shadowClearance, watch } from './helpers'

const DELETE_RE = /^https:\/\/webapi\.115\.com\/rb\/delete/

test.describe('目录导航', () => {
  test('根目录页：面包屑显示根目录', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    const current = page.locator('.breadcrumbs [aria-current="page"]')
    await expect(current).toHaveText('根目录')
    await expect(current.locator('svg')).toHaveCSS('width', '16px')
    await expect(current.locator('svg')).toHaveCSS('height', '16px')
    expect(errors).toEqual([])
  })

  test('星标页：面包屑显示星标', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    await page.getByRole('link', { name: '星标', exact: true }).click()

    await expect(page).toHaveURL(/#\/drive\/star$/)
    const current = page.locator('.breadcrumbs [aria-current="page"]')
    await expect(current).toHaveText('星标')
    await expect(current.locator('svg')).toHaveCSS('width', '16px')
    await expect(current.locator('svg')).toHaveCSS('height', '16px')
    expect(errors).toEqual([])
  })

  test('点文件夹进入子目录：hash 变化、按新 cid 请求、渲染子目录', async ({ page }) => {
    const errors = watch(page)
    const reqs = record(page, FILES_RE)
    await boot(page)

    await row(page, '动漫').click()

    /** hash 路由 /drive/:area?/:cid? → #/drive/1001 */
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    /** 渲染子目录 12 项 */
    await expect(page.getByRole('list', { name: '文件列表' })).toHaveAttribute('data-file-list-total', '12')
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()

    /** 发出了 cid=1001 的 /files 请求 */
    const sub = reqs.find(r => r.url.searchParams.get('cid') === '1001')
    expect(sub).toBeTruthy()
    expect(sub!.url.searchParams.get('offset')).toBe('0')

    /** 面包屑：根目录入口 + 当前目录 Pill */
    const crumbs = page.locator('.breadcrumbs')
    const root = crumbs.getByRole('link', { name: '根目录' })
    await expect(root).toHaveAttribute('href', '#/drive')
    await expect(root.locator('svg')).toHaveCSS('width', '16px')
    await expect(root.locator('svg')).toHaveCSS('height', '16px')
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText('动漫')

    expect(errors).toEqual([])
  })

  test('右键当前目录路径项打开文件操作菜单并操作该目录', async ({ page }) => {
    const errors = watch(page)
    const operations: string[] = []
    await boot(page, {
      mocks: api => api.override(SHORTCUTS_RE, ({ route, request }) => {
        if (request.method() === 'GET')
          return json(route, { state: true, data: { list: [] } })
        operations.push(request.postData() ?? '')
        return json(route, { state: true })
      }),
    })

    await row(page, '动漫').click()
    const current = page.locator('.breadcrumbs [aria-current="page"]')
    await current.click({ button: 'right' })

    await expect(menu(page).getByRole('menuitem')).toHaveText([
      '置顶',
      '星标',
      '打标签',
      '设为快捷入口',
      '移动',
      '重命名',
      '删除',
    ])
    await menu(page).getByRole('menuitem', { name: '设为快捷入口' }).click()

    await expect.poll(() => operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { file_id: '1001', op: 'add' },
    ])

    await page.locator('.breadcrumbs').getByRole('link', { name: '根目录' }).click({ button: 'right' })
    await expect(menu(page).getByRole('menuitem')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('删除当前目录后返回直接上级目录', async ({ page }) => {
    const errors = watch(page)
    const animePath = filesRes(dirs['1001']!, 0, 30).path
    const season = {
      ...dirs['0']!.items[0]!,
      cid: '1003',
      n: '第一季',
      ns: '第一季',
      pid: '1001',
    }
    const seasonPath = [
      ...animePath,
      { ...animePath[1]!, cid: '1003', name: '第一季', pid: '1001', p_cid: '1001' },
    ]
    const operations: string[] = []
    let deleted = false
    await boot(page, {
      mocks: (api) => {
        api.override(FILES_RE, ({ route, url }) => {
          const cid = url.searchParams.get('cid') ?? '0'
          if (cid === '1001') {
            return json(route, {
              ...filesRes({ cid, name: '动漫', items: [season] }, 0, 30),
              path: animePath,
            })
          }
          if (cid !== '1003')
            return
          if (deleted)
            return json(route, filesRes(dirs['0']!, 0, 30))
          return json(route, {
            ...filesRes({ cid, name: '第一季', items: [dirs['1001']!.items[0]!] }, 0, 30),
            path: seasonPath,
          })
        })
        api.override(DELETE_RE, ({ route, request }) => {
          operations.push(request.postData() ?? '')
          deleted = true
          return json(route, { state: true })
        })
      },
    })

    await row(page, '动漫').click()
    await row(page, '第一季').click()
    await page.locator('.breadcrumbs [aria-current="page"]').click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: '删除' }).click()
    await page.getByRole('dialog', { name: '提示' }).getByRole('button', { name: '确认' }).click()

    await expect.poll(() => operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { 'fid[0]': '1003', 'pid': '1001' },
    ])
    await expect(page.locator('.breadcrumbs [aria-current="page"]')).toHaveText('动漫')
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    expect(errors).toEqual([])
  })

  test('面包屑的悬浮阴影不被头部容器裁切', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    await row(page, '动漫').click()
    const crumb = page.locator('.breadcrumbs').getByRole('link', { name: '根目录' })
    await expect(crumb).toBeVisible()

    await expect.poll(() => shadowClearance(crumb)).toBeGreaterThanOrEqual(24)

    expect(errors).toEqual([])
  })

  test('面包屑返回根目录：hash 回退、按 cid=0 重新请求', async ({ page }) => {
    const errors = watch(page)
    const reqs = record(page, FILES_RE)
    await boot(page)

    await row(page, '动漫').click()
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()

    await page.locator('.breadcrumbs').getByRole('link', { name: '根目录' }).click()

    /** handleClickPath 以 cid='' 导航 → #/drive/ */
    await expect(page).toHaveURL(/#\/drive\/?$/)
    await expect(row(page, '演示视频 01.mp4')).toBeVisible()
    await expect(page.getByRole('list', { name: '文件列表' })).toHaveAttribute('data-file-list-total', '43')

    /** 返回后不复用旧结果，再次请求根目录 */
    const back = reqs.filter(r => r.url.searchParams.get('cid') === '0')
    expect(back.length).toBeGreaterThanOrEqual(2)

    expect(errors).toEqual([])
  })

  test('浏览器后退：恢复上一目录内容', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    await row(page, '动漫').click()
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()

    await page.goBack()

    /** 回到根目录后重新请求并渲染 */
    await expect(page).toHaveURL(/#\/drive\/0?$/)
    await expect(row(page, '演示视频 01.mp4')).toBeVisible()
    await expect(page.getByRole('list', { name: '文件列表' })).toHaveAttribute('data-file-list-total', '43')

    /** 再次前进到子目录 */
    await page.goForward()
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()

    expect(errors).toEqual([])
  })
})
