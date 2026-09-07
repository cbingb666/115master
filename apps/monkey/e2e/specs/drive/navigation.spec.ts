import { expect, test } from '@playwright/test'
import { dirs, FILES_RE, filesRes, json, SHORTCUTS_RE } from '../../support'
import { boot, header, menu, record, row, shadowClearance, watch } from './helpers'

const DELETE_RE = /^https:\/\/webapi\.115\.com\/rb\/delete/
const MOVE_RE = /^https:\/\/webapi\.115\.com\/files\/move(?:\?|$)/
const MOVE_PROGRESS_RE = /^https:\/\/webapi\.115\.com\/files\/move_progress/

test.describe('目录导航', () => {
  test('共享目录导航：根目录禁用返回，子目录支持返回和路径跳转', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    const navigation = page.getByRole('group', { name: '目录导航', exact: true })
    const back = navigation.getByRole('button', { name: '返回上级目录' })
    await expect(back).toBeVisible()
    await expect(back).toBeDisabled()
    await expect(navigation.getByRole('button', { name: '查看路径，当前：根目录' })).toHaveText('根目录')

    await row(page, '动漫').click()
    await expect(navigation.getByRole('button', { name: '查看路径，当前：动漫' })).toBeVisible()
    await back.click()
    await expect(row(page, '电影')).toBeVisible()
    await expect(back).toBeDisabled()

    await row(page, '电影').click()
    await navigation.getByRole('button', { name: '查看路径，当前：电影' }).click()
    const hierarchy = page.getByRole('navigation', { name: '目录层级' })
    await expect(hierarchy.locator('[aria-current="location"]')).toContainText('电影')
    await hierarchy.getByRole('button', { name: '根目录', exact: true }).click()
    await expect(row(page, '动漫')).toBeVisible()
    await expect(hierarchy).toBeHidden()
    expect(errors).toEqual([])
  })

  test('星标页仅显示信息胶囊，不提供目录导航', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    await page.getByRole('link', { name: '星标', exact: true }).click()

    await expect(page).toHaveURL(/#\/drive\/star$/)
    await expect(header(page).getByText('星标', { exact: true })).toBeVisible()
    await expect(header(page).getByRole('group', { name: '目录导航', exact: true })).toHaveCount(0)
    await expect(header(page).getByRole('button', { name: '返回上级目录' })).toHaveCount(0)
    await expect(header(page).getByRole('button', { name: /^查看路径/ })).toHaveCount(0)
    await expect(header(page).getByRole('button', { name: '星标', exact: true })).toHaveCount(0)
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

    const current = header(page).getByRole('button', { name: '查看路径，当前：动漫' })
    await expect(current).toContainText('根目录')
    await expect(current).toContainText('动漫')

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
    const current = header(page).getByRole('button', { name: /^查看路径/ })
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

    await header(page).getByRole('button', { name: '返回上级目录' }).click()
    await header(page).getByRole('button', { name: '查看路径，当前：根目录' }).click({ button: 'right' })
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
    await header(page).getByRole('button', { name: '查看路径，当前：第一季' }).click({ button: 'right' })
    await menu(page).getByRole('menuitem', { name: '删除' }).click()
    await page.getByRole('dialog', { name: '提示' }).getByRole('button', { name: '确认' }).click()

    await expect.poll(() => operations.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual([
      { 'fid[0]': '1003', 'pid': '1001' },
    ])
    await expect(header(page).getByRole('button', { name: '查看路径，当前：动漫' })).toBeVisible()
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    expect(errors).toEqual([])
  })

  test('目录导航的悬浮阴影不被头部容器裁切', async ({ page }) => {
    const errors = watch(page)
    await boot(page)

    await row(page, '动漫').click()
    const crumb = header(page).getByRole('button', { name: '查看路径，当前：动漫' })
    await expect(crumb).toBeVisible()

    await expect.poll(() => shadowClearance(crumb)).toBeGreaterThanOrEqual(24)

    expect(errors).toEqual([])
  })

  test('返回根目录：hash 回退、按 cid=0 重新请求', async ({ page }) => {
    const errors = watch(page)
    const reqs = record(page, FILES_RE)
    await boot(page)

    await row(page, '动漫').click()
    await expect(page).toHaveURL(/#\/drive\/1001$/)
    await expect(row(page, '动漫 第01话.mp4')).toBeVisible()

    await header(page).getByRole('button', { name: '返回上级目录' }).click()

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

  for (const width of [1440, 900, 375]) {
    test(`${width}px 长目录名称收缩，路径可查看并跳转`, async ({ page }, info) => {
      const errors = watch(page)
      const name = '很长的目录名称.示例系列.第一季.1080p.Extended.Edition.完整收藏版本'
      await page.setViewportSize({ width, height: 900 })
      await boot(page, {
        mocks: api => api.override(FILES_RE, ({ route, url }) => {
          if (url.searchParams.get('cid') !== '1001')
            return
          return json(route, {
            ...filesRes(dirs['1001']!, 0, 30),
            path: [
              ...filesRes(dirs['1002']!, 0, 30).path,
              { ...filesRes(dirs['1001']!, 0, 30).path[1]!, name, pid: '1002' },
            ],
          })
        }),
      })
      const back = header(page).getByRole('button', { name: '返回上级目录' })
      const root = header(page).getByRole('button', { name: '查看路径，当前：根目录' })
      await expect(root).toHaveCSS('height', '40px')
      await expect(back).toHaveCSS('height', '40px')
      const rootBox = await root.boundingBox()
      expect(rootBox!.width).toBeLessThan(150)

      await row(page, '动漫').click()
      const trigger = header(page).getByRole('button', { name: `查看路径，当前：${name}` })
      await expect(trigger).toBeVisible()
      await expect(back).toBeEnabled()
      await expect(trigger).toHaveCSS('height', '40px')
      const button = await trigger.boundingBox()
      const previous = await back.boundingBox()
      const search = await header(page).getByRole('button', { name: '搜索', exact: true }).boundingBox()
      expect(Math.abs(button!.y - previous!.y)).toBeLessThanOrEqual(1)
      expect(button!.x + button!.width).toBeLessThanOrEqual(search!.x)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await trigger.click()

      const hierarchy = page.getByRole('navigation', { name: '目录层级' })
      await expect(hierarchy.locator('[aria-current="location"]')).toContainText(name)
      if (width >= 640) {
        const popup = page.getByRole('dialog', { name: '路径', exact: true })
        await expect.poll(async () => {
          const box = await popup.boundingBox()
          return box ? box.width >= button!.width && box.x >= 0 && box.x + box.width <= width : false
        }).toBe(true)
      }
      else {
        await expect(page.getByRole('dialog', { name: '路径', exact: true })).toBeVisible()
      }
      await expect(hierarchy.locator('[aria-current="location"]')).toBeInViewport()
      await page.screenshot({ path: info.outputPath('drive-path.png') })
      await hierarchy.getByRole('button', { name: '电影', exact: true }).click()
      await expect(row(page, '电影 1.mp4')).toBeVisible()
      await expect(page).toHaveURL(/#\/drive\/1002$/)
      await expect(hierarchy).toBeHidden()
      expect(errors).toEqual([])
    })
  }

  for (const target of ['返回按钮', '路径']) {
    test(`拖拽文件通过${target}移动到上级目录`, async ({ page }) => {
      const errors = watch(page)
      const moves: string[] = []
      await boot(page, {
        mocks: (api) => {
          api.override(MOVE_RE, ({ route, request }) => {
            moves.push(request.postData() ?? '')
            return json(route, { state: true })
          })
          api.override(MOVE_PROGRESS_RE, ({ route }) => json(route, { state: true, progress: 100 }))
        },
      })
      await row(page, '动漫').click()
      const source = row(page, '动漫 第01话.mp4').locator('.cursor-grab').first()
      const from = await source.boundingBox()
      expect(from).not.toBeNull()
      await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
      await page.mouse.down()
      await page.mouse.move(from!.x + from!.width / 2 + 10, from!.y + from!.height / 2)

      if (target === '路径') {
        const trigger = await header(page).getByRole('button', { name: /^查看路径/ }).boundingBox()
        expect(trigger).not.toBeNull()
        await page.mouse.move(trigger!.x + trigger!.width / 2, trigger!.y + trigger!.height / 2, { steps: 5 })
        await expect(page.getByRole('navigation', { name: '目录层级' })).toBeVisible()
      }
      const destination = target === '返回按钮'
        ? header(page).getByRole('button', { name: '返回上级目录' })
        : page.getByRole('navigation', { name: '目录层级' }).getByRole('button', { name: '根目录', exact: true })
      const to = await destination.boundingBox()
      expect(to).not.toBeNull()
      await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 5 })
      await page.mouse.up()

      const dialog = page.getByRole('dialog', { name: '确认移动' })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: '移动', exact: true }).click()
      await expect.poll(() => moves.length).toBe(1)
      expect(Object.fromEntries(new URLSearchParams(moves[0]))).toMatchObject({ pid: '0' })
      await expect(page.getByRole('navigation', { name: '目录层级' })).toBeHidden()
      expect(errors).toEqual([])
    })
  }
})
