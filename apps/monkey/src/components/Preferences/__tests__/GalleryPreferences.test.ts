// @vitest-environment jsdom
import { PopupHost } from '@115master/ui'
import { fireEvent, getByLabelText, getByRole, queryByRole, within } from '@testing-library/dom'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { useGallerySettings } from '@/gallery/preferences'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { userSettings } from '@/utils/userSettings'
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
  userSettings.value.showPlayerMovieInfo = false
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

function categoryBlock(root: HTMLElement, category: string) {
  return root.querySelector<HTMLElement>(`[data-cat-block="${category}"]`)!
}

function chainText(root: HTMLElement, category: string) {
  const chain = categoryBlock(root, category).querySelector(`[data-cat-chain="${category}"]`)
  return chain?.textContent?.replace(/\s+/g, '') ?? ''
}

async function openAdjust(root: HTMLElement, label: string) {
  const block = categoryBlock(root, label === '电影' ? 'movie' : label === '剧集' ? 'tv_episode' : label === '动画' ? 'anime' : 'jav_code')
  const button = within(block).getByRole<HTMLButtonElement>('button', { name: '调整' })
  button.click()
  await nextTick()
  return getByRole(root, 'region', { name: `${label}来源顺序` })
}

describe('新版 GalleryPreferences 交互', () => {
  it('一屏展示播放页、来源顺序四分类与需要 Key；无分类标签页、推荐首选、底部提示条和未启用折叠区', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()

    expect(getByRole(root, 'region', { name: '播放页' })).toBeTruthy()
    expect(getByRole(root, 'region', { name: '来源顺序' })).toBeTruthy()
    expect(getByRole(root, 'region', { name: '需要 Key' })).toBeTruthy()
    expect(root.querySelectorAll('input[type="radio"]')).toHaveLength(0)
    expect(root.textContent).not.toContain('开关对所有分类生效')
    expect(root.textContent).not.toContain('推荐首选')
    expect(root.querySelector('[data-source-feedback-toast]')).toBeNull()
    expect(root.querySelector('details')).toBeNull()
    expect(root.querySelector('summary')).toBeNull()

    /** 播放页展示影片信息开关位于顶部「播放页」组 */
    const playerToggle = getByRole<HTMLInputElement>(root, 'switch', { name: '播放页展示影片信息' })
    expect(playerToggle.checked).toBe(false)
    playerToggle.click()
    await nextTick()
    expect(userSettings.value.showPlayerMovieInfo).toBe(true)

    /** NFO 位于来源顺序组 */
    const nfoToggle = getByRole<HTMLInputElement>(root, 'switch', { name: '优先读取本地 NFO' })
    expect(nfoToggle.checked).toBe(true)
    nfoToggle.click()
    await nextTick()
    expect(settings.permission.preferences.nfo).toBe(false)

    /** 四行展示各分类启用来源顺序 */
    expect(chainText(root, 'movie')).toBe('豆瓣→Cinemeta→IMDb→Bangumi→JustWatch')
    expect(chainText(root, 'tv_episode')).toBe('豆瓣→Cinemeta→IMDb→TVmaze→Bangumi→JustWatch')
    expect(chainText(root, 'anime')).toBe('Bangumi→AniList→豆瓣→JustWatch→IMDb')
    expect(chainText(root, 'jav_code')).toBe('JavDB→JavBus')

    /** 默认不出现拖动柄、来源开关、恢复默认 */
    expect(root.querySelector('button[aria-label*="拖动排序"]')).toBeNull()
    expect(queryByRole(root, 'button', { name: '恢复默认' })).toBeNull()
    expect(queryByRole(root, 'switch', { name: '启用 豆瓣' })).toBeNull()

    /** 需要 Key 三行，Endpoint 收在高级中，底部说明保留 */
    for (const id of ['TMDB', 'StashDB', 'ThePornDB']) {
      const block = root.querySelector<HTMLElement>(`[data-source-config="${id}"]`)!
      expect(block).not.toBeNull()
      expect(block.textContent).toContain(id)
      expect(within(block).getByRole('button', { name: '填写 Key' })).toBeTruthy()
    }
    expect(root.textContent).toContain('电影 · 剧集 · 动画')
    expect(root.textContent).toContain('填好 Key 就加入对应分类并启用，之后可在「调整」里改顺序或关闭。')
    expect(queryByRole(root, 'textbox', { name: 'Endpoint' })).toBeNull()
  })

  it('调整面板内可拖动排序、关闭与重新启用来源，分类之间互不影响，并可按分类恢复默认', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()
    const initialSignal = settings.permission.signal

    const panel = await openAdjust(root, '电影')
    expect(panel.textContent).toContain('调整顺序')
    expect(panel.textContent).toContain('拖动左侧手柄排序。')
    const reset = within(panel).getByRole<HTMLButtonElement>('button', { name: '恢复默认' })
    expect(reset.disabled).toBe(true)

    const activeList = within(panel).getByRole('list', { name: '已启用来源' })
    const activeItems = [...activeList.querySelectorAll<HTMLLIElement>('li[data-source-id]')]
    expect(activeItems.map(item => item.dataset.sourceId)).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])
    expect(activeItems.map(item => item.textContent?.match(/^\d/)?.[0])).toEqual(['1', '2', '3', '4', '5'])
    expect(activeItems.every(item => item.querySelector('button[aria-label*="拖动排序"]'))).toBe(true)
    expect(within(panel).queryByRole('list', { name: '已关闭来源' })).toBeNull()

    /** 关闭电影分类的 JustWatch：只影响电影，其他分类保持启用，且不撤权不中断 signal */
    const justWatchSwitch = within(activeList).getByRole<HTMLInputElement>('switch', { name: '启用 JustWatch' })
    justWatchSwitch.click()
    await nextTick()
    expect(settings.categoryEnabled.movie).not.toContain('JustWatch')
    expect(settings.categoryEnabled.tv_episode).toContain('JustWatch')
    expect(settings.categoryEnabled.anime).toContain('JustWatch')
    expect(settings.permission.preferences.sites.map(site => site.name)).toContain('JustWatch')
    expect(settings.permission.revoked).toBe(false)
    expect(initialSignal.aborted).toBe(false)
    expect(chainText(root, 'tv_episode')).toContain('JustWatch')
    expect(chainText(root, 'movie')).toBe('豆瓣→Cinemeta→IMDb→Bangumi')

    const closedList = within(panel).getByRole('list', { name: '已关闭来源' })
    const closedItem = closedList.querySelector<HTMLLIElement>('li[data-source-id="JustWatch"]')!
    expect(closedItem).not.toBeNull()
    const closedSwitch = within(closedList).getByRole<HTMLInputElement>('switch', { name: '启用 JustWatch' })
    expect(closedSwitch.checked).toBe(false)
    expect(document.activeElement).toBe(closedSwitch)
    expect(within(panel).getByRole('list', { name: '已启用来源' }).querySelectorAll('li')).toHaveLength(4)

    /** 键盘将 Douban 下移到第 2 位 */
    const handle = within(panel).getByRole<HTMLButtonElement>('button', { name: /电影，豆瓣，第 1 位，拖动排序/ })
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true }))
    await nextTick()
    expect(settings.categoryOrders.movie).toEqual(['Cinemeta', 'Douban', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
    expect(settings.categoryEnabled.movie).toEqual(['Cinemeta', 'Douban', 'IMDb', 'Bangumi'])
    expect(settings.categoryOrders.anime[0]).toBe('Bangumi')
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: '恢复默认' }).disabled).toBe(false)
    expect(settings.permission.changeKind).toBe('reordered')
    expect(settings.permission.affectedCategories).toEqual(['movie'])

    /** 重新启用 JustWatch：在记忆槽位插回，已关闭区消失 */
    within(panel).getByRole('list', { name: '已关闭来源' }).querySelector<HTMLInputElement>('input[data-switch-source="JustWatch"]')!.click()
    await nextTick()
    expect(settings.categoryEnabled.movie).toEqual(['Cinemeta', 'Douban', 'IMDb', 'Bangumi', 'JustWatch'])
    expect(within(panel).queryByRole('list', { name: '已关闭来源' })).toBeNull()
    expect(document.activeElement).toBe(within(panel).getByRole('switch', { name: '启用 JustWatch' }))

    /** 仅恢复电影分类顺序，其他分类与来源启用状态不受影响 */
    storeAnimeCustomOrder(settings)
    within(panel).getByRole('button', { name: '恢复默认' }).click()
    await nextTick()
    expect(settings.categoryOrders.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
    expect(settings.categoryEnabled.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch'])
    expect(settings.categoryOrders.anime[0]).toBe('AniList')
    expect(within(panel).getByRole<HTMLButtonElement>('button', { name: '恢复默认' }).disabled).toBe(true)

    /** 收起后调整态交互全部消失 */
    within(categoryBlock(root, 'movie')).getByRole('button', { name: '收起' }).click()
    await nextTick()
    expect(queryByRole(root, 'region', { name: '电影来源顺序' })).toBeNull()
    expect(root.querySelector('button[aria-label*="拖动排序"]')).toBeNull()
  })

  it('被关闭的来源只出现在该分类的调整面板中，切换分类会收起上一个面板', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()
    const moviePanel = await openAdjust(root, '电影')
    within(moviePanel).getByRole('switch', { name: '启用 JustWatch' }).click()
    await nextTick()
    expect(root.textContent).not.toContain('JustWatch →')
    expect(within(moviePanel).getByRole('list', { name: '已关闭来源' }).textContent).toContain('JustWatch')
    expect(settings.categoryEnabled.movie).not.toContain('JustWatch')
    expect(chainText(root, 'movie')).not.toContain('JustWatch')

    const tvPanel = await openAdjust(root, '剧集')
    expect(queryByRole(root, 'region', { name: '电影来源顺序' })).toBeNull()
    expect(within(tvPanel).queryByRole('list', { name: '已关闭来源' })).toBeNull()
    expect(within(tvPanel).getByRole('list', { name: '已启用来源' }).textContent).toContain('JustWatch')

    await openAdjust(root, '电影')
    expect(within(getByRole(root, 'region', { name: '电影来源顺序' })).getByRole('list', { name: '已关闭来源' }).textContent).toContain('JustWatch')
  })

  it('主站地址：JavDB / JavBus 收进行内高级，改动即保存并使旧地址授权失效', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()
    const panel = await openAdjust(root, '番号')

    expect(within(panel).getAllByRole('button', { name: '高级' })).toHaveLength(2)
    expect(queryByRole(panel, 'textbox', { name: '主站地址' })).toBeNull()

    const javBusRow = panel.querySelector<HTMLElement>('li[data-source-id="JavBus"]')!
    within(javBusRow).getByRole('button', { name: '高级' }).click()
    await nextTick()
    const originInput = within(javBusRow).getByRole<HTMLInputElement>('textbox', { name: '主站地址' })
    expect(originInput.value).toBe(DEFAULT_JAV_ORIGINS.JavBus)

    const custom = 'https://javbus.example.test'
    fireEvent.input(originInput, { target: { value: custom } })
    fireEvent.change(originInput, { target: { value: custom } })
    await nextTick()

    expect(userSettings.value.javOrigins.JavBus).toBe(custom)
    expect(settings.categoryEnabled.jav_code).not.toContain('JavBus')
    expect(settings.categoryEnabled.jav_code).toContain('JavDB')
    const closedList = within(panel).getByRole('list', { name: '已关闭来源' })
    expect(closedList.textContent).toContain('JavBus')
    expect(panel.querySelector('[data-source-config="JavBus"]')).toBeNull()

    /** 重新启用自定义地址后行内展示地址，并可恢复默认 */
    within(closedList).getByRole('switch', { name: '启用 JavBus' }).click()
    await nextTick()
    expect(settings.categoryEnabled.jav_code).toContain('JavBus')
    const enabledRow = panel.querySelector<HTMLElement>('li[data-source-id="JavBus"]')!
    expect(enabledRow.textContent).toContain(custom)
    within(enabledRow).getByRole('button', { name: '高级' }).click()
    await nextTick()
    within(enabledRow).getByRole('button', { name: '恢复默认' }).click()
    await nextTick()
    expect(userSettings.value.javOrigins.JavBus).toBe(DEFAULT_JAV_ORIGINS.JavBus)
    expect(settings.categoryEnabled.jav_code).not.toContain('JavBus')
  })

  it('填写 Key 自动加入对应分类并启用，移除 Key 后退出分类与调整面板', async () => {
    const root = mountGalleryPreferences()
    const settings = useGallerySettings()
    vi.mocked(hostMovieService.testConnection).mockResolvedValue('connected')

    const tmdb = root.querySelector<HTMLElement>('[data-source-config="TMDB"]')!
    within(tmdb).getByRole('button', { name: '填写 Key' }).click()
    await nextTick()
    const input = getByLabelText<HTMLInputElement>(tmdb, 'API Read Access Token')
    fireEvent.input(input, { target: { value: 'demo-token' } })
    await nextTick()
    within(tmdb).getByRole('button', { name: '保存并连接' }).click()

    await vi.waitFor(() => expect(within(tmdb).getByRole('button', { name: '管理' })).toBeTruthy())
    expect(hostMovieService.testConnection).toHaveBeenCalledWith('TMDB', { token: 'demo-token' }, expect.any(AbortSignal))
    expect(settings.permission.preferences.sites.map(site => site.name)).toContain('TMDB')
    expect(settings.categoryEnabled.movie).toContain('TMDB')
    expect(settings.categoryEnabled.tv_episode).toContain('TMDB')
    expect(settings.categoryEnabled.anime).toContain('TMDB')
    expect(chainText(root, 'movie')).toContain('JustWatch→TMDB')
    expect(chainText(root, 'tv_episode')).toContain('JustWatch→TMDB')
    expect(chainText(root, 'anime')).toContain('IMDb→TMDB')

    /** 在电影调整中关闭 TMDB 只影响电影 */
    const moviePanel = await openAdjust(root, '电影')
    within(moviePanel).getByRole('switch', { name: '启用 TMDB' }).click()
    await nextTick()
    expect(settings.categoryEnabled.movie).not.toContain('TMDB')
    expect(settings.categoryEnabled.tv_episode).toContain('TMDB')
    expect(chainText(root, 'movie')).not.toContain('TMDB')
    expect(chainText(root, 'tv_episode')).toContain('TMDB')
    const closedList = within(moviePanel).getByRole('list', { name: '已关闭来源' })
    expect(closedList.querySelector('li[data-source-id="TMDB"]')).not.toBeNull()

    /** 展开 StashDB 的高级 Endpoint */
    const stash = root.querySelector<HTMLElement>('[data-source-config="StashDB"]')!
    within(stash).getByRole('button', { name: '填写 Key' }).click()
    await nextTick()
    expect(within(stash).queryByRole('textbox', { name: 'Endpoint' })).toBeNull()
    within(stash).getByRole('button', { name: '高级 · Endpoint' }).click()
    await nextTick()
    expect(within(stash).getByRole<HTMLInputElement>('textbox', { name: 'Endpoint' }).value).toBe('https://stashdb.org/graphql')
    within(stash).getByRole('button', { name: '取消' }).click()
    await nextTick()

    /** 移除 TMDB Key：退出所有分类与调整面板，底部说明保留 */
    within(tmdb).getByRole('button', { name: '管理' }).click()
    await nextTick()
    within(tmdb).getByRole('button', { name: '移除 Key' }).click()
    await vi.waitFor(() => expect(within(tmdb).getByRole('button', { name: '填写 Key' })).toBeTruthy())
    expect(settings.permission.preferences.sites.map(site => site.name)).not.toContain('TMDB')
    expect(settings.categoryEnabled.tv_episode).not.toContain('TMDB')
    expect(chainText(root, 'tv_episode')).not.toContain('TMDB')
    expect(chainText(root, 'anime')).not.toContain('TMDB')
    expect(root.textContent).toContain('填好 Key 就加入对应分类并启用，之后可在「调整」里改顺序或关闭。')
  })
})

function storeAnimeCustomOrder(settings: ReturnType<typeof useGallerySettings>) {
  settings.setCategoryOrder('anime', ['AniList', 'Bangumi', 'Douban', 'JustWatch', 'IMDb'])
}
