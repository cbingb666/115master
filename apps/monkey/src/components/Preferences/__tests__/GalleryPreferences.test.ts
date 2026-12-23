// @vitest-environment jsdom
import { PopupHost } from '@115master/ui'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { setGalleryMatchingRowCount } from '@/gallery/matchingState'
import { useGallerySettings } from '@/gallery/preferences'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import GalleryPreferences from '../GalleryPreferences'

const user = reactive({ state: { data: { uid: '101' } } })
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))
vi.mock('@/adapters/movieSource', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource')>()
  return {
    ...actual,
    hostMovieService: {
      ...actual.hostMovieService,
      testConnection: vi.fn(async () => 'connected' as const),
    },
  }
})

let pinia: ReturnType<typeof createPinia>
const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  user.state.data.uid = '101'
  setGalleryMatchingRowCount(0)
  localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    media: '',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  disposePinia(pinia)
  setGalleryMatchingRowCount(0)
  saveTmdb(tmdbConfigId(), '')
  localStorage.clear()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function mountGalleryPreferences() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(GalleryPreferences) }) })
  app.use(pinia)
  app.mount(root)
  apps.push(app)
  return root
}

describe('galleryPreferences 新版「NFO 独立置顶 + 四分类独立排序 + 一键恢复默认排序」', () => {
  it('顶部独立 NFO 无手柄无编号，四分类独立展示推荐首选与未启用折叠区，支持键盘重排与一键恢复全部默认排序', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()

    /** 1. 顶部独立「优先读取本地 NFO」行：无手柄、无编号、无推荐徽章 */
    const nfoSection = root.querySelector('section[aria-label="优先读取本地 NFO"]')!
    expect(nfoSection).not.toBeNull()
    expect(nfoSection.textContent).toContain('优先读取本地 NFO')
    expect(nfoSection.textContent).toContain('先读同目录的同名资料，缺失时再联网。')
    expect(nfoSection.textContent).not.toContain('推荐')
    expect(nfoSection.querySelector('button')).toBeNull()

    /** 2. 默认展示「电影」分组：豆瓣(推荐首选) -> Cinemeta -> IMDb -> Bangumi -> JustWatch，折叠未启用 TMDB */
    const activeIds = () => [...root.querySelectorAll<HTMLLIElement>('li[data-source-active="true"]')].map(el => el.dataset.sourceId)
    expect(activeIds()).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])
    const movieBadges = [...root.querySelectorAll('li[data-source-active="true"]')]
      .filter(el => el.textContent?.includes('推荐首选'))
      .map(el => (el as HTMLLIElement).dataset.sourceId)
    expect(movieBadges).toEqual(['Douban'])

    const details = root.querySelector('details')!
    expect(details.querySelector('summary')?.textContent).toContain('未启用 · 1')
    expect(details.querySelector('summary')?.textContent).toContain('TMDB')
    expect(details.textContent).toContain('配置 API Key')

    /** 恢复默认排序按钮在默认态禁用 */
    const resetBtn = () => [...root.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === '恢复全部默认排序')!
    expect(resetBtn().disabled).toBe(true)

    /** 3. 切换到「动画」分组：Bangumi 为第 1 位带「推荐首选」，AniList 带「跳过纯中文」 */
    const selectGroup = async (label: string) => {
      const radio = root.querySelector<HTMLInputElement>(`input[type="radio"][aria-label="${label}"]`)!
      radio.checked = true
      radio.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
    }
    await selectGroup('动画')
    expect(activeIds()).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'])
    expect(root.querySelector('li[data-source-id="Bangumi"]')?.textContent).toContain('推荐首选')
    expect(root.querySelector('li[data-source-id="AniList"]')?.textContent).toContain('跳过纯中文')

    /** 4. 在动画组用 Alt+ArrowDown 将 Bangumi 移到第 2 位：整组「推荐首选」消失，且不影响电影组 */
    const bangumiHandle = root.querySelector<HTMLButtonElement>('button[aria-label^="动画，Bangumi"]')!
    bangumiHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }))
    await nextTick()
    expect(activeIds()).toEqual(['AniList', 'Bangumi', 'Douban', 'JustWatch', 'IMDb'])
    expect(root.querySelector('section[aria-label="在线来源顺序"]')?.textContent).not.toContain('推荐首选')
    expect(settings.categoryOrders.movie[0]).toBe('Douban')
    expect(resetBtn().disabled).toBe(false)
    expect(root.querySelector('[role="status"]')?.textContent).toBe('动画 · Bangumi 已移至第 2 位')

    /** 5. 关闭 NFO 后点击「恢复全部默认排序」：动画恢复 Bangumi 推荐首选，NFO 仍保持关闭，按钮重新禁用 */
    const nfoToggle = nfoSection.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    nfoToggle.click()
    await nextTick()
    expect(settings.permission.preferences.nfo).toBe(false)

    resetBtn().click()
    await nextTick()
    expect(activeIds()).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'])
    expect(root.querySelector('li[data-source-id="Bangumi"]')?.textContent).toContain('推荐首选')
    expect(settings.permission.preferences.nfo).toBe(false)
    expect(resetBtn().disabled).toBe(true)
    expect(root.querySelector('[role="status"]')?.textContent).toBe('已恢复全部默认排序')

    // 6. 切到「番号」分组并验证长廊匹配中提示与 TMDB 测试连接按钮
    await selectGroup('番号')
    expect(activeIds()).toEqual(['JavDB', 'JavBus'])
    expect(root.querySelector('li[data-source-id="JavDB"]')?.textContent).toContain('推荐首选')
    expect(root.querySelector('details summary')?.textContent).toContain('StashDB、ThePornDB')

    setGalleryMatchingRowCount(2)
    await nextTick()
    expect(root.textContent).toContain('长廊匹配中。调序后保留已有封面，未匹配和失败项自动重试。')

    /** 验证 TMDB 表单具备「测试连接」按钮且可调用 hostMovieService.testConnection */
    const tmdbForm = root.querySelector<HTMLElement>('[data-source-config="TMDB"]')!
    const tmdbInput = tmdbForm.querySelector<HTMLInputElement>('input[type="password"]')!
    tmdbInput.value = 'demo-token'
    tmdbInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const tmdbTestBtn = [...tmdbForm.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === '测试连接')!
    expect(tmdbTestBtn).toBeDefined()
    tmdbTestBtn.click()
    await vi.waitFor(() => expect(hostMovieService.testConnection).toHaveBeenCalledWith('TMDB', { token: 'demo-token' }, expect.any(AbortSignal)))
  })
})
