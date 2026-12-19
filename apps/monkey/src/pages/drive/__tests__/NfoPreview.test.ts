// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { NfoPreviewState } from '../useNfoPreview'
import { ModalHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { NfoPreview } from '../NfoPreview'

let app: ReturnType<typeof createApp> | undefined

function fileItem(name: string): Share.Entity.FileItem {
  return {
    fc: 1,
    fid: `fid-${name}`,
    n: name,
    cid: '23',
    pc: name,
    s: 1024,
  } as Share.Entity.FileItem
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('aria-label') === 'NFO 内容')
      return 640
    return this.tagName === 'PRE' ? 240 : 40
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
})

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it('小文本与空 NFO 保持单 pre 渲染', async () => {
  const state = ref<NfoPreviewState>({
    item: fileItem('small.nfo'),
    status: 'ready',
    document: { raw: '第一行\n第二行' },
    artwork: [],
  })
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(NfoPreview, { state: state.value }) })
  app.mount(host)
  await nextTick()

  const pres = host.querySelectorAll('pre')
  expect(pres).toHaveLength(1)
  expect(pres[0]?.textContent).toBe('第一行\n第二行')

  state.value = {
    item: fileItem('empty.nfo'),
    status: 'ready',
    document: { raw: '' },
    artwork: [],
  }
  await nextTick()
  expect(host.querySelectorAll('pre')).toHaveLength(1)
  expect(host.querySelector('pre')?.textContent).toBe('文件为空')
})

it('大体积纯文本 NFO 按块虚拟化渲染，滚动后展示后续内容', async () => {
  const lines = Array.from({ length: 1200 }, (_, i) => `LOG-LINE-${String(i + 1).padStart(4, '0')} ${'x'.repeat(60)}`)
  const raw = lines.join('\n')
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(NfoPreview, {
      state: {
        item: fileItem('huge.nfo'),
        status: 'ready',
        document: { raw },
        artwork: [],
      },
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))

  const initialPres = host.querySelectorAll('pre[data-index]')
  expect(initialPres.length).toBeLessThan(20)
  const initialText = Array.from(initialPres, el => el.textContent ?? '').join('')
  expect(initialText).toContain('LOG-LINE-0001')
  expect(initialText).not.toContain('LOG-LINE-1200')

  const region = host.querySelector<HTMLElement>('[role="region"][aria-label="NFO 内容"]')!
  region.scrollTop = 200_000
  region.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() => {
    const mounted = Array.from(host.querySelectorAll('pre[data-index]'), el => el.textContent ?? '').join('')
    expect(mounted).toContain('LOG-LINE-1200')
  })
  expect(host.querySelectorAll('pre[data-index]').length).toBeLessThan(20)
})

it('超长单行无换行 NFO 仍安全切分虚拟化，避免单 pre 堆积全文', async () => {
  const raw = `HEAD-${'Z'.repeat(80_000)}-TAIL`
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(NfoPreview, {
      state: {
        item: fileItem('single-line.nfo'),
        status: 'ready',
        document: { raw },
        artwork: [],
      },
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))

  const mounted = [...host.querySelectorAll('pre[data-index]')]
  expect(mounted.length).toBeLessThan(15)
  for (const pre of mounted)
    expect((pre.textContent ?? '').length).toBeLessThanOrEqual(3072)
  expect(mounted[0]?.textContent).toContain('HEAD-')
})

it('小体积与大体积 ASCII 字符画 NFO 均保留等宽不折行与放大切换', async () => {
  const border = `░▒▓${'█'.repeat(70)}▓▒░`
  const smallArt = `${border}\n   SMALL-ART\n${border}`
  const state = ref<NfoPreviewState>({
    item: fileItem('art-small.nfo'),
    status: 'ready',
    document: { raw: smallArt },
    artwork: [],
  })
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(NfoPreview, { state: state.value }) })
  app.mount(host)
  await nextTick()

  expect(host.querySelectorAll('pre')).toHaveLength(1)
  expect(host.querySelector('pre')?.textContent).toBe(smallArt)
  const zoomButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent === '放大' || btn.textContent === '适应宽度')!
  expect(zoomButton().textContent).toBe('放大')
  zoomButton().click()
  await nextTick()
  expect(zoomButton().textContent).toBe('适应宽度')

  const largeArt = Array.from({ length: 700 }, (_, i) => (i % 2 === 0 ? border : `│ LINE-${String(i).padStart(4, '0')} ${' '.repeat(58)}│`)).join('\n')
  state.value = {
    item: fileItem('art-large.nfo'),
    status: 'ready',
    document: { raw: largeArt },
    artwork: [],
  }
  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))
  expect(host.querySelectorAll('pre[data-index]').length).toBeLessThan(20)
  expect(host.querySelector('pre[data-index]')?.className).toContain('whitespace-pre')
})

it('包含电影详情的大体积 XML NFO 切至原文后按块虚拟化显示', async () => {
  const filler = Array.from({ length: 600 }, (_, i) => `  <tag>tag-${i}-${'a'.repeat(60)}</tag>`).join('\n')
  const raw = `<movie>\n  <title>虚拟化影片</title>\n${filler}\n</movie>`
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(ModalHost, null, () => h(NfoPreview, {
      state: {
        item: fileItem('movie.nfo'),
        status: 'ready',
        document: {
          raw,
          movie: { title: '虚拟化影片', tags: [] },
        },
        artwork: [],
      },
    })),
  })
  app.mount(host)
  await nextTick()

  expect(host.querySelectorAll('pre')).toHaveLength(0)
  const rawRadio = host.querySelector<HTMLInputElement>('input[type="radio"][value="raw"]')!
  rawRadio.click()
  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))
  expect(host.querySelector('pre[data-index]')?.textContent).toContain('<title>虚拟化影片</title>')
})
