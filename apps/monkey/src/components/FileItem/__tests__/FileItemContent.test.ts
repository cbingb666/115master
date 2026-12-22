// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { registerFallbackRouter } from '@/app/optionalRouter'
import { router } from '@/app/router'
import FileItemContent from '../FileItemContent'

vi.mock('@/app/router', () => ({
  router: {
    push: vi.fn(),
    currentRoute: {
      value: {
        name: 'drive',
        path: '/drive/search/42',
        params: { area: 'search', cid: '42' },
        query: { keyword: '旅行', type: '4', date: '2026-10', suffix: 'mp4', tags: 'travel', page: '3' },
      },
    },
  },
}))
registerFallbackRouter(router as never)

const apps: ReturnType<typeof createApp>[] = []

function render(data: Share.Entity.FilesItem, search = false, keyword = '', viewType: 'list' | 'card' = 'list') {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    render: () => h(FileItemContent, {
      data,
      search,
      keyword,
      viewType,
      pathSelect: false,
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function mount(n: string, ns?: string) {
  return render({ n, ns, fc: 1 } as Share.Entity.FilesItem).querySelector<HTMLElement>('[title]')!
}

afterEach(() => {
  vi.clearAllMocks()
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

describe('fileItemContent search names', () => {
  it.each(['list', 'card'] as const)('%s 的评分与收藏独立展示，也覆盖搜索结果', (viewType) => {
    const file = { fc: 1, n: '旅行.mp4', m: 1, score: 4 } as Share.Entity.FilesItem
    for (const search of [false, true]) {
      const root = render(file, search, '旅行', viewType)
      expect(getByRole(root, 'img', { name: '评分 4 星，满分 5 星' })).toBeDefined()
      expect(root.textContent).toContain('已收藏')
      const unrated = render({ ...file, score: 0 }, search, '旅行', viewType)
      expect(queryByRole(unrated, 'img', { name: /评分/ })).toBeNull()
      expect(unrated.textContent).toContain('已收藏')
    }
  })
  it.each([
    { keyword: '旅行.mp4', ns: '' },
    { keyword: '', ns: '<em>旅行.mp4</em>' },
  ])('保留扩展名时仍保留跨文件名和后缀的命中范围：%j', ({ keyword, ns }) => {
    const root = render({ fc: 1, n: '旅行.mp4', ns } as Share.Entity.FilesItem, true, keyword)
    const name = root.querySelector<HTMLElement>('[title="旅行.mp4"]')!
    expect(name.textContent).toBe('旅行.mp4')
    expect([...name.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('旅行.mp4')
  })

  it('搜索列表命中中段关键词时使用居中命中窗口，搜索卡片使用两行省略', () => {
    const longName = 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv'
    const listRoot = render({ fc: 1, n: longName } as Share.Entity.FilesItem, true, 'BluRay', 'list')
    const listName = listRoot.querySelector<HTMLElement>(`[title="${longName}"]`)!
    expect(listName.textContent).toBe(longName)
    expect(listName.querySelector('mark')?.textContent).toBe('BluRay')
    expect(listName.querySelector('bdi.app-file-name-tail')?.textContent).toBe('GROUP.mkv')

    const cardRoot = render({ fc: 1, n: longName } as Share.Entity.FilesItem, true, 'BluRay', 'card')
    const cardName = cardRoot.querySelector<HTMLElement>(`[title="${longName}"]`)!
    expect(cardName.className).toContain('line-clamp-2')
    expect(cardName.textContent).toBe(longName)
    expect(cardName.querySelector('mark')?.textContent).toBe('BluRay')
  })

  it('普通卡片与搜索卡片均展示时间和大小，文件夹仅展示时间', () => {
    const data = { fc: 1, n: '旅行.mp4', t: '2024-01-02 03:04', s: '1024' } as Share.Entity.FilesItem
    const folder = { fc: 0, n: '旅行相册', t: '2024-01-02 03:04' } as Share.Entity.FilesItem
    const card = render(data, false, '', 'card')
    const folderCard = render(folder, false, '', 'card')
    const search = render(data, true, '', 'card')
    expect(card.querySelector('[data-tip="创建时间"]')).not.toBeNull()
    expect(card.querySelector('.app-font-file-size')?.textContent).toBe('1 KB')
    expect(folderCard.querySelector('[data-tip="创建时间"]')).not.toBeNull()
    expect(folderCard.querySelector('.app-font-file-size')).toBeNull()
    expect(search.querySelector('[data-tip="创建时间"]')).not.toBeNull()
    expect(search.querySelector('.app-font-file-size')).not.toBeNull()
  })

  it('条目只显示日期时间，悬停和无障碍说明保留创建时间含义', () => {
    const data = { fc: 1, n: '旅行.mp4', t: '2024-01-02 03:04' } as Share.Entity.FilesItem
    for (const search of [false, true]) {
      const root = render(data, search)
      const time = root.querySelector<HTMLElement>('[data-tip="创建时间"]')
      expect(time).not.toBeNull()
      expect(time!.title).toBe('创建时间：2024-01-02 03:04')
      expect(time!.getAttribute('aria-label')).toBe('创建时间：2024-01-02 03:04')
      expect(time!.textContent).toBe('2024-01-02 03:04')
      expect(root.querySelector('[data-tip="修改时间"]')).toBeNull()
    }
  })

  it('搜索结果点标签追加筛选且保留目录、关键词及其他条件，回到第一页', () => {
    const root = render({ fc: 1, n: '旅行.mp4', fl: [{ id: 'coast', name: '海岸' }] } as Share.Entity.FilesItem, true)
    root.querySelector<HTMLButtonElement>('[aria-label="筛选标签：海岸"]')!.click()
    expect(router.push).toHaveBeenCalledWith({
      path: '/drive/search/42',
      query: { keyword: '旅行', type: '4', date: '2026-10', suffix: 'mp4', tags: 'coast,travel', page: '1' },
    })
  })

  it('重复点击已选标签不会重复编码，普通目录仍使用原有标签浏览入口', () => {
    const data = { fc: 1, n: '旅行.mp4', fl: [{ id: 'travel', name: '旅行' }] } as Share.Entity.FilesItem
    render(data, true).querySelector<HTMLButtonElement>('[aria-label="筛选标签：旅行"]')!.click()
    expect(router.push).toHaveBeenLastCalledWith({
      path: '/drive/search/42',
      query: { keyword: '旅行', type: '4', date: '2026-10', suffix: 'mp4', tags: 'travel', page: '1' },
    })
    render(data).querySelector<HTMLButtonElement>('[aria-label="筛选标签：旅行"]')!.click()
    expect(router.push).toHaveBeenLastCalledWith({ name: 'drive', query: { tags: 'travel' } })
  })

  it.each([
    '<em style="color:red;background:yellow">Test-0</em>',
    '<font color="red" style="background:yellow">Test-0</font>',
    '<mark>Test-0</mark>',
    '<span style="color:red;background-color:yellow">Test-0</span>',
  ])('renders server highlights as semantic marks without server presentation: %s', (html) => {
    const name = mount('Test-0 & notes.mp4', `${html} &amp; notes.mp4`)
    expect(name.textContent).toBe('Test-0 & notes.mp4')
    expect(name.title).toBe('Test-0 & notes.mp4')
    expect(name.querySelector('mark')?.textContent).toBe('Test-0')
    expect(name.querySelector('[style], [color], em, font')).toBeNull()
  })

  it('keeps multiple matches and nested text while dropping unrelated HTML and attributes', () => {
    const name = mount('Test-0 & Test-0.mp4', '<em onclick="alert(1)"><b>Test-0</b></em> &amp; <em>Test-0</em>.mp4<img src="invalid" onerror="alert(1)">')
    expect(name.textContent).toBe('Test-0 & Test-0.mp4')
    expect([...name.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('Test-0Test-0')
    expect(name.querySelector('img, [onclick], [onerror]')).toBeNull()
  })

  it('renders filenames without server HTML as literal text', () => {
    const name = mount('<Test-0> & notes.mp4')
    expect(name.textContent).toBe('<Test-0> & notes.mp4')
    expect(name.title).toBe('<Test-0> & notes.mp4')
    expect(name.querySelector('test-0, img, script, mark')).toBeNull()
  })

  it('skips template HTML parsing for plain filenames when ns has no tags', () => {
    const createElement = vi.spyOn(document, 'createElement')
    const innerHtmlSetter = vi.spyOn(Element.prototype, 'innerHTML', 'set')
    try {
      const plain = mount('示例文档 001.txt', '示例文档 001.txt')
      expect(plain.textContent).toBe('示例文档 001.txt')
      expect(plain.title).toBe('示例文档 001.txt')
      expect(plain.querySelector('mark')).toBeNull()

      const escaped = mount('Test-0 & notes.mp4', 'Test-0 &amp; notes.mp4')
      expect(escaped.textContent).toBe('Test-0 & notes.mp4')
      expect(escaped.title).toBe('Test-0 & notes.mp4')
      expect(escaped.querySelector('mark')).toBeNull()

      const fallbackPlain = mount('', 'plain-fallback.txt')
      expect(fallbackPlain.textContent).toBe('plain-fallback.txt')
      expect(fallbackPlain.title).toBe('plain-fallback.txt')

      const templateCalls = createElement.mock.calls.filter(([tag]) => tag === 'template')
      expect(templateCalls).toHaveLength(0)
      expect(innerHtmlSetter).not.toHaveBeenCalled()
    }
    finally {
      createElement.mockRestore()
      innerHtmlSetter.mockRestore()
    }
  })

  it('decodes entity-only ns when n is empty and reuses template across highlighted items', () => {
    const decoded = mount('', 'Test-0 &amp; notes.mp4')
    expect(decoded.textContent).toBe('Test-0 & notes.mp4')
    expect(decoded.title).toBe('Test-0 & notes.mp4')

    const createElement = vi.spyOn(document, 'createElement')
    try {
      const first = mount('Alpha.mp4', '<em>Alpha</em>.mp4')
      const second = mount('Beta.mp4', '<em>Beta</em>.mp4')
      expect([...first.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('Alpha')
      expect([...second.querySelectorAll('mark')].map(mark => mark.textContent).join('')).toBe('Beta')
      const templateCalls = createElement.mock.calls.filter(([tag]) => tag === 'template')
      expect(templateCalls).toHaveLength(0)
    }
    finally {
      createElement.mockRestore()
    }
  })
})
