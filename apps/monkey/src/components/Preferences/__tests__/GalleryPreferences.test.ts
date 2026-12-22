// @vitest-environment jsdom
import { PopupHost } from '@115master/ui'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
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

describe('galleryPreferences 统一影片外部源设置', () => {
  it('展示全部 12 项来源、推荐标签、免 Key 默认开启与需 Key 未配置态「配置 API Key」入口，并支持键盘重排', async () => {
    const root = mountGalleryPreferences()
    const rows = [...root.querySelectorAll<HTMLLIElement>('li[data-source-id]')]
    expect(rows.map(row => row.dataset.sourceId)).toEqual([
      'NFO',
      'JavDB',
      'JavBus',
      'Douban',
      'JustWatch',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
      'TMDB',
      'StashDB',
      'ThePornDB',
    ])

    /** 推荐标签覆盖 5 项主力来源 */
    const recommendedIds = rows
      .filter(row => row.textContent?.includes('推荐'))
      .map(row => row.dataset.sourceId)
    expect(recommendedIds).toEqual(['NFO', 'JavDB', 'Douban', 'JustWatch', 'Bangumi'])

    // 免 Key 源全部默认开启，需 Key 源全部默认关闭且显示「配置 API Key」
    for (const id of ['NFO', 'JavDB', 'JavBus', 'Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'AniList']) {
      const row = root.querySelector(`li[data-source-id="${id}"]`)!
      const toggle = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      expect(toggle.checked, id).toBe(true)
      expect(toggle.disabled, id).toBe(false)
    }
    for (const id of ['TMDB', 'StashDB', 'ThePornDB']) {
      const row = root.querySelector(`li[data-source-id="${id}"]`)!
      const toggle = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      expect(toggle.checked, id).toBe(false)
      expect(toggle.disabled, id).toBe(true)
      expect(row.textContent).toContain('配置 API Key')
    }

    /** 键盘 Alt+ArrowUp 将「豆瓣」从第 4 位上移至第 3 位，且触发状态播报 */
    const doubanHandle = root.querySelector<HTMLButtonElement>('button[aria-label="拖动排序：豆瓣"]')!
    doubanHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }))
    await nextTick()
    const settings = useGallerySettings()
    expect(settings.displayOrder.slice(0, 5)).toEqual(['NFO', 'JavDB', 'Douban', 'JavBus', 'JustWatch'])
    expect(settings.order.slice(0, 4)).toEqual(['JavDB', 'Douban', 'JavBus', 'JustWatch'])
    expect(root.querySelector('[role="status"]')?.textContent).toBe('豆瓣 已移至第 3 位')

    /** 切换本地 NFO 开关实时同步到偏好状态 */
    const nfoToggle = root.querySelector<HTMLInputElement>('li[data-source-id="NFO"] input[type="checkbox"]')!
    nfoToggle.click()
    await nextTick()
    expect(settings.permission.preferences.nfo).toBe(false)
  })
})
