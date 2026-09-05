import { expect, test } from '@playwright/test'
import { json, setupHarness } from '../../support'
import { EPISODES, installVideoMocks, showControls, videoUrl, watch } from './support'

const LABEL_RE = /^https:\/\/webapi\.115\.com\/label\/list/

/** 当前视频的文件操作：顶部快捷入口与播放器右键菜单。 */
test.describe('视频文件操作', () => {
  test('顶部提供打标签、重命名和删除入口', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page, {
      mocks: (api) => {
        installVideoMocks(api)
        api.override(LABEL_RE, ({ route }) => json(route, {
          state: true,
          data: { total: 0, list: [] },
        }))
      },
    })
    await page.goto(videoUrl(EPISODES[0].pc))
    await showControls(page)

    await page.getByRole('button', { name: '打标签' }).click()
    const tags = page.getByRole('dialog', { name: '打标签' })
    await expect(tags).toBeVisible()
    await tags.getByRole('button', { name: '取消' }).click()
    await expect(tags).toBeHidden()
    await showControls(page)

    await page.getByRole('button', { name: '重命名' }).click()
    const rename = page.getByRole('dialog', { name: '重命名' })
    await expect(rename).toBeVisible()
    await rename.getByRole('button', { name: '取消' }).click()
    await expect(rename).toBeHidden()
    await showControls(page)

    await page.getByRole('button', { name: '删除' }).click()
    const remove = page.getByRole('dialog', { name: '提示' })
    await expect(remove).toContainText('确定删除吗？')
    await remove.getByRole('button', { name: '取消' }).click()

    expect(errors).toEqual([])
  })

  test('右键菜单提供当前视频的完整文件操作', async ({ page }) => {
    const errors = watch(page)
    await setupHarness(page, {
      mocks: api => installVideoMocks(api),
    })
    await page.goto(videoUrl(EPISODES[0].pc))

    await page.locator('[data-app-video-player]').click({ button: 'right' })

    await expect(
      page.getByRole('menu', { name: '播放器操作' }).getByRole('menuitem'),
    ).toContainText([
      '置顶',
      '星标',
      '打标签',
      '移动',
      '提到上级',
      '重命名',
      '删除',
      '偏好设置',
      'Statistics',
    ])
    expect(errors).toEqual([])
  })
})
