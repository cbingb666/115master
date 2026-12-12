// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { useDriveNfoPreview } from '../useNfoPreview'

const boundary = vi.hoisted(() => ({ resolve: vi.fn(), request: vi.fn(), list: vi.fn(), image: vi.fn() }))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: boundary.resolve }, image: { getFilesImage: boundary.image } },
}))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: boundary.request } }))
vi.mock('@/hooks/useDriveList/query', () => ({ fetchDriveListPage: boundary.list }))

const scopes: ReturnType<typeof effectScope>[] = []
function file(name: string, cid = '23', size = 32) {
  return {
    fc: 1,
    fid: `${cid}/${name}`,
    n: name,
    cid,
    pc: name,
    s: size,
    u: 'https://images.example/art',
  } as Share.Entity.FileItem
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => resolve = done)
  return { promise, resolve }
}

function setup(items: Share.Entity.FilesItem[] = [], complete = true) {
  const files = shallowRef(items)
  const active = ref(true)
  const route = ref('/drive/23')
  const scope = effectScope()
  scopes.push(scope)
  const preview = scope.run(() => useDriveNfoPreview({
    active: () => active.value,
    route: () => route.value,
    items: () => files.value,
    complete: () => complete,
  }))!
  return { preview, active, route, files }
}

beforeEach(() => {
  vi.resetAllMocks()
  boundary.resolve.mockImplementation(name => Promise.resolve({ url: { url: `https://download.example/${name}` } }))
  boundary.request.mockImplementation(() => Promise.resolve(new Response('<movie><title>灯塔来信</title></movie>')))
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  document.body.replaceChildren()
})

it('预览中文编码 XML，并在关闭后回到触发预览的文件', async () => {
  const { preview } = setup()
  const trigger = document.createElement('button')
  const close = document.createElement('button')
  document.body.append(trigger, close)
  trigger.focus()
  boundary.request.mockResolvedValueOnce(new Response(Uint8Array.from([
    ...new TextEncoder().encode('<?xml version="1.0" encoding="big5"?><movie><title>'),
    0xA4,
    0xA4,
    0xA4,
    0xE5,
    ...new TextEncoder().encode('</title></movie>'),
  ])))
  const item = file('movie.NFO')

  expect(preview.open(item)).toBe(true)
  close.focus()
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({
    item,
    status: 'ready',
    document: { movie: { title: '中文' } },
  }))
  preview.close()
  expect(preview.state.value).toBeUndefined()
  expect(document.activeElement).toBe(trigger)
  expect(boundary.list).not.toHaveBeenCalled()
})

it('按 CP437 解码 NFO 字符画，保留原始换行与制表符', async () => {
  const { preview } = setup()
  const lines = [
    [0x09, 0xDA, 0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xBF, 0x0D, 0x0A],
    [0x09, 0xB3, 0xB0, 0xB1, 0xB2, 0xFE, 0xDB, 0xB3, 0x0D, 0x0A],
    [0x09, 0xB3, 0xDC, 0xDD, 0xDE, 0xDF, 0xDB, 0xB3, 0x0D, 0x0A],
    [0x09, 0xC0, 0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xD9, 0x0D, 0x0A],
  ]
  boundary.request.mockResolvedValueOnce(new Response(Uint8Array.from(lines.flat()), {
    headers: { 'Content-Type': 'application/octet-stream' },
  }))

  preview.open(file('scene.nfo'))
  await vi.waitFor(() => expect(preview.state.value?.status).toBe('ready'))
  expect(preview.state.value).toMatchObject({
    status: 'ready',
    document: { raw: '\t┌─────┐\r\n\t│░▒▓■█│\r\n\t│▄▌▐▀█│\r\n\t└─────┘\r\n' },
    artwork: [],
  })
})

it.each([
  { format: 'CP437 渐变', bytes: Uint8Array.of(0xB0, 0xB1, 0xB2, 0xDB, 0xDC, 0xDD, 0xDE, 0xDF, 0xB0, 0x0A), raw: '░▒▓█▄▌▐▀░\n' },
  { format: 'CP437 偶数长度框线', bytes: Uint8Array.of(0xDA, 0xC4, 0xC4, 0xC4, 0xC4, 0xBF, 0x0A, 0xC0, 0xC4, 0xC4, 0xC4, 0xC4, 0xD9), raw: '┌────┐\n└────┘' },
  { format: 'UTF-8 字符画', bytes: new TextEncoder().encode('░▒▓█▄▌▐▀░\n'), raw: '░▒▓█▄▌▐▀░\n' },
  { format: 'UTF-16LE 字符画', bytes: Uint8Array.of(0xFF, 0xFE, 0x0C, 0x25, 0, 0x25, 0, 0x25, 0x10, 0x25), raw: '┌──┐' },
  { format: 'GBK 中文', bytes: Uint8Array.of(0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xC4, 0xB5, 0xC4), raw: '哪哪哪哪的', charset: 'gbk' },
])('预览 $format 原文', async ({ bytes, raw, charset }) => {
  const { preview } = setup()
  const headers = charset ? { 'Content-Type': `text/plain; charset=${charset}` } : undefined
  boundary.request.mockResolvedValueOnce(new Response(bytes, { headers }))

  preview.open(file('scene.nfo'))
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({ status: 'ready', document: { raw } }))
})

it('切换文件中止旧请求，离开目录后完成的响应不会重新打开预览', async () => {
  const { preview, route, active } = setup()
  const early = deferred<Response>()
  const late = deferred<Response>()
  boundary.request.mockReturnValueOnce(early.promise).mockReturnValueOnce(late.promise)

  preview.open(file('first.nfo'))
  await vi.waitFor(() => expect(boundary.request).toHaveBeenCalledTimes(1))
  const firstSignal = boundary.request.mock.calls[0]![1].signal as AbortSignal
  preview.open(file('second.nfo'))
  await vi.waitFor(() => expect(boundary.request).toHaveBeenCalledTimes(2))
  expect(firstSignal.aborted).toBe(true)
  early.resolve(new Response('<movie><title>旧文件</title></movie>'))
  await early.promise
  expect(preview.state.value).toMatchObject({ status: 'loading', item: { n: 'second.nfo' } })
  const secondSignal = boundary.request.mock.calls[1]![1].signal as AbortSignal
  route.value = '/drive/98'
  expect(secondSignal.aborted).toBe(true)
  late.resolve(new Response('<movie><title>已关闭</title></movie>'))
  await late.promise
  expect(preview.state.value).toBeUndefined()

  active.value = false
  expect(preview.open(file('second.nfo'))).toBe(false)
})

it('列表刷新保留当前预览，文件改名或移出目录时关闭', async () => {
  const item = file('灯塔来信.nfo')
  const { preview, files } = setup([item])
  preview.open(item)
  await vi.waitFor(() => expect(preview.state.value?.status).toBe('ready'))
  files.value = [{ ...item }, file('其他.nfo')]
  expect(preview.state.value?.status).toBe('ready')
  files.value = [{ ...item, n: '新名字.nfo' }]
  expect(preview.state.value).toBeUndefined()

  files.value = [item]
  preview.open(item)
  const signal = boundary.resolve.mock.calls[1]![1] as AbortSignal
  files.value = []
  expect(signal.aborted).toBe(true)
  expect(preview.state.value).toBeUndefined()
})

it('读取失败后可以重试，超出预览上限时不会获取直链', async () => {
  const { preview } = setup()
  boundary.request.mockResolvedValueOnce(new Response('失败', { status: 503 }))
  const item = file('movie.nfo')
  preview.open(item)
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({ status: 'error', message: expect.stringContaining('503') }))
  preview.retry()
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({ status: 'ready', item }))
  expect(boundary.resolve).toHaveBeenCalledTimes(2)

  preview.open(file('long.nfo', '23', 2 * 1024 * 1024 + 1))
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({ status: 'error', message: expect.stringContaining('2 MiB') }))
  expect(boundary.resolve).toHaveBeenCalledTimes(2)
})

it('只在同一文件的父目录补找图，正文不等待图片', async () => {
  const item = file('灯塔来信.NFO')
  const wrong = file('灯塔来信-poster.jpg', '81')
  const poster = file('灯塔来信-poster.jpg')
  const listing = deferred<{ items: Share.Entity.FileItem[], total: number }>()
  boundary.list.mockReturnValueOnce(listing.promise)
  const { preview } = setup([item, wrong], false)

  preview.open(item)
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({
    status: 'ready',
    document: { movie: { title: '灯塔来信' } },
    artwork: [],
  }))
  expect(boundary.list).toHaveBeenCalledWith(expect.objectContaining({ cid: '23' }), expect.any(AbortSignal))
  listing.resolve({ items: [item, poster], total: 2 })
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({
    status: 'ready',
    artwork: [{ role: 'poster', file: poster }],
  }))
})

it('候选图目录读取失败仍可查看原文与详情', async () => {
  const { preview } = setup([], false)
  boundary.list.mockRejectedValueOnce(new Error('目录读取失败'))
  preview.open(file('movie.nfo'))
  await vi.waitFor(() => expect(boundary.list).toHaveBeenCalledOnce())
  expect(preview.state.value).toMatchObject({
    status: 'ready',
    document: { raw: '<movie><title>灯塔来信</title></movie>', movie: { title: '灯塔来信' } },
    artwork: [],
  })
})

it('仅为匹配的无缩略图文件补查图片，个别失败不影响正文和演员头像', async () => {
  const item = file('示例.nfo')
  const images = ['示例-poster.jpg', '头像.png', '无关图片.png'].map(name => ({ ...file(name), u: '' }))
  const { preview } = setup([item, ...images])
  boundary.request.mockResolvedValueOnce(new Response('<movie><title>示例</title><actor><name>演员甲</name><thumb>头像.png</thumb></actor></movie>'))
  boundary.image.mockRejectedValueOnce(new Error('海报不可用')).mockResolvedValueOnce({
    state: true,
    data: { source_url: 'https://images.example/actor.png' },
  })

  preview.open(item)
  await vi.waitFor(() => expect(preview.state.value).toMatchObject({
    status: 'ready',
    document: { movie: { title: '示例' } },
    artwork: [{ role: 'actor', actor: '演员甲', file: { u: 'https://images.example/actor.png' } }],
  }))
  expect(boundary.image.mock.calls.map(([params]) => params.pickcode)).toEqual(['示例-poster.jpg', '头像.png'])
  expect(images.map(image => image.u)).toEqual(['', '', ''])
})
