// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { GalleryRead, GalleryRequest, SourceOptions } from '..'
import type { GalleryPreferences, GallerySite } from '../../preferences'
import { createSourceRateLimiterPool, getPrimaryRating } from '@115master/movie-source'
import { afterEach, expect, it, vi } from 'vitest'
import { createGallerySources, createOriginVerificationState } from '..'

const db: GallerySite = { name: 'JavDB', origin: 'https://db.example.test', images: ['https://img.example.test'] }
const bus: GallerySite = { name: 'JavBus', origin: 'https://bus.example.test', images: ['https://bus.example.test'] }
const defaults = { nfo: false, online: false, sites: [db, bus] }
const text = new TextEncoder()

function zeroDelayLimiter() {
  return createSourceRateLimiterPool({
    policies: {
      JavDB: { minIntervalMs: 0 },
      JavBus: { minIntervalMs: 0 },
      Douban: { minIntervalMs: 0 },
      JustWatch: { minIntervalMs: 0 },
      Bangumi: { minIntervalMs: 0 },
      IMDb: { minIntervalMs: 0 },
      TVmaze: { minIntervalMs: 0 },
      AniList: { minIntervalMs: 0 },
      TMDB: { minIntervalMs: 0 },
      StashDB: { minIntervalMs: 0 },
      ThePornDB: { minIntervalMs: 0 },
    },
  })
}

function file(fid: string, n: string, size = 3): Share.Entity.FileItem {
  return { fid, n, fc: 1, iv: Number(n.endsWith('.mp4')), s: size, pc: `pick-${fid}`, cid: '42' } as Share.Entity.FileItem
}
const video = file('1', 'ABC-123.1080p.mp4')
const other = file('2', 'DEF-456.mp4')
function response(body: string | object) {
  return { status: 200, headers: new Headers(), bytes: text.encode(typeof body === 'string' ? body : JSON.stringify(body)) }
}
function setup(
  prefs: Partial<GalleryPreferences> = {},
  items?: Share.Entity.FileItem[],
  total = items?.length ?? 0,
  extra: Partial<SourceOptions> = {},
) {
  const controller = new AbortController()
  const options: SourceOptions = {
    cid: '42',
    permission: { uid: '101', signal: controller.signal, revision: 1, revoked: false, preferences: { ...defaults, ...prefs } },
    snapshot: items && { items, total, order: 'file_name', asc: 1, fcMix: 0 },
    rateLimiter: zeroDelayLimiter(),
    localNfoWindowMs: 0,
    ...extra,
  }
  const source = createGallerySources(options)
  const read = vi.fn<GalleryRead>()
  const ctx = { read, signal: new AbortController().signal }
  return { source, read, ctx, controller }
}

function page(data: Share.Entity.FileItem[], count = data.length, offset = 0) {
  return response({ state: true, count, data, offset, order: 'file_name', is_asc: 1, fc_mix: 0 })
}

function local(xml: string, siblings: Share.Entity.FileItem[] = []) {
  const nfo = file('3', 'aBc-123.1080p.NFO', text.encode(xml).length)
  const state = setup({ nfo: true, online: true }, [video, nfo, ...siblings])
  state.read.mockResolvedValueOnce(response({ state: true, file_url: 'https://dl.115cdn.net/example' }))
    .mockResolvedValueOnce(response(xml))
  return state
}

afterEach(() => vi.useRealTimers())

it.each(Array.from({ length: 4 }, (_, i) => [Boolean(i & 1), Boolean(i & 2)]))('许可 NFO %s、在线 %s 独立决定资料请求', async (nfo, online) => {
  const { source, read, ctx } = setup({ nfo, online, sites: [db] })
  read.mockImplementation(async request => request.kind === 'directory' ? page([video]) : response('<div class="movie-list"></div>'))
  expect((await source.resolve(video, ctx)).confirmed).toBe(true)
  expect(read.mock.calls.map(([request]) => request.kind)).toEqual([...(nfo ? ['directory'] : []), ...(online ? ['metadata'] : [])])
})

it('完整目录共享，五页各 200 项正好收齐，后页同名冲突不可换源', async () => {
  const { source, read, ctx } = setup({ nfo: true, online: true, sites: [db] }, [video, other], 1002)
  const extra = Array.from({ length: 1000 }, (_, index) => file(String(index + 3), '虚构.txt'))
  extra.splice(998, 2, file('1001', 'ABC-123.1080p.nfo'), file('1002', 'abc-123.1080p.NFO'))
  read.mockImplementation(async (req) => {
    if (req.kind !== 'directory')
      return response('<div class="movie-list"></div>')
    const params = new URL(req.url).searchParams
    const offset = Number(params.get('offset'))
    return page(extra.slice(offset - 2, offset + 198), 1002, offset)
  })
  const results = await Promise.all([source.resolve(video, ctx), source.resolve(other, ctx)])
  expect(results[0].meta.status).toBe('ambiguous')
  expect(results[1].meta.status).toBe('ready')
  const pages = read.mock.calls.filter(([req]) => req.kind === 'directory')
  expect(pages).toHaveLength(5)
  for (const [req] of pages) {
    const params = new URL(req.url).searchParams
    expect(params.get('limit')).toBe('200')
    expect(params.has('type')).toBe(false)
  }
})

it('已知六页零请求，重页、变总数、父目录不一致均停止', async () => {
  const tooMany = setup({ nfo: true }, [video], 1002)
  expect((await tooMany.source.resolve(video, tooMany.ctx)).confirmed).toBe(false)
  expect(tooMany.read).not.toHaveBeenCalled()
  for (const bad of [page([video], 2, 1), page([other], 3, 1), page([{ ...other, cid: '43' }], 2, 1)]) {
    const { source, read, ctx } = setup({ nfo: true, online: true }, [video], 2)
    read.mockResolvedValueOnce(bad)
    expect((await source.resolve(video, ctx)).meta.status).toBe('incomplete')
    expect(read).toHaveBeenCalledTimes(1)
  }
})

it('隐藏第二部视频时不用通用项，即使文件名是 movie.mp4', async () => {
  const current = file('1', 'movie.mp4')
  const { source, read, ctx } = setup({ nfo: true }, [current, file('3', 'movie.nfo')], 3)
  read.mockResolvedValueOnce(page([other], 3, 2))
  expect((await source.resolve(current, ctx)).meta.movie).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(1)
})

it('唯一专属优先，声明顺序、数字顺序、同校验值去重，头像独立且不读外链', async () => {
  const xml = `<movie><title>风</title><premiered>2025-11-01</premiered><genre>剧情</genre>
    <poster>poster.jpg</poster><actor><name>示例甲</name><thumb>actor.jpg</thumb></actor><actor><name>示例乙</name><thumb>https://other.example.test/actor.jpg</thumb></actor>
    <fanart><thumb>../other.jpg</thumb><thumb>https://other.example.test/h.jpg</thumb><thumb>scene.jpg</thumb></fanart>
    <thumb aspect="fanart">scene-copy.jpg</thumb></movie>`
  const { source, read, ctx, controller } = local(xml, [
    file('4', 'movie.nfo'),
    file('5', 'actor.jpg'),
    file('6', 'poster.jpg'),
    { ...file('7', 'scene.jpg'), sha: 'same' },
    { ...file('8', 'scene-copy.jpg'), sha: 'same' },
    ...Array.from({ length: 11 }, (_, i) => file(String(20 - i), `ABC-123.1080p-fanart${11 - i}.jpg`)),
  ])
  const result = await source.resolve(video, ctx)
  expect(result.meta.movie).toMatchObject({ title: '风', year: '2025', genres: [{ name: '剧情' }] })
  expect(result.portraits?.map(image => image.id)).toEqual(['NFO:5'])
  expect(result.poster?.id).toBe('NFO:6')
  expect(result.stills.map(item => item.id)).toEqual(['NFO:7', ...Array.from({ length: 11 }, (_, i) => `NFO:${10 + i}`)])
  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls[0]?.[0].url).toBe('https://webapi.115.com/files/download?pickcode=pick-3')
  read.mockResolvedValueOnce(response({ state: true, file_url: 'https://dl.115cdn.net/image' })).mockResolvedValueOnce(response('abc'))
  expect((await result.stills[11]!.load(ctx))?.size).toBe(3)
  controller.abort()
  await expect(result.stills[0]!.load(ctx)).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).toHaveBeenCalledTimes(4)
})

it('具名默认评分优先，忽略个人分、无量表、缺来源和越界值', async () => {
  const invalid = '<rating name="缺量表"><value>3</value></rating><rating max="5" name="NFO"><value>2</value></rating><rating max="5" name="越界"><value>6</value></rating>'
  const valid = '<rating name="甲" max="10"><value>8</value></rating><rating name="乙" max="5" default="true"><value>4.2</value></rating>'
  for (const ratings of [invalid, invalid + valid]) {
    const { source, ctx } = local(`<movie><userrating>9</userrating><ratings>${ratings}</ratings></movie>`, [file('5', 'ABC-123.1080p-fanart.jpg')])
    expect(getPrimaryRating((await source.resolve(video, ctx)).meta.movie)).toEqual(ratings === invalid ? undefined : { name: '乙', value: 4.2, max: 5, default: true, votes: undefined })
  }
})

it('禁止外部实体、同名歧义、超大 NFO、未声明的下载域名', async () => {
  const bad = local('<!DOCTYPE test><movie/>')
  const conflict = local('<movie><fanart>img.jpg</fanart></movie>', [file('6', 'img.jpg'), file('7', 'IMG.JPG')])
  const huge = setup({ nfo: true }, [video, file('4', 'movie.nfo', 2097153)])
  const redirect = setup({ nfo: true }, [video, file('4', 'movie.nfo')])
  redirect.read.mockResolvedValueOnce(response({ state: true, file_url: 'https://dl.115cdn.net.example.test/image' }))
  for (const { source, ctx } of [bad, conflict, huge, redirect])
    expect((await source.resolve(video, ctx)).confirmed).toBe(false)
  expect(huge.read).not.toHaveBeenCalled()
  expect(redirect.read).toHaveBeenCalledTimes(1)
})

const hit = '<div class="item"><a href="/v/demo"><span class="uid">ABC-123</span></a></div>'
const search = (html: string) => response(`<div class="movie-list">${html}</div>`)
function detail(urls: string[], extra = '') {
  return response(`<div class="panel-block"><strong>番号:</strong><span class="value">ABC-123</span></div>
<strong class="current-title">站点标题</strong>${extra}
<div class="preview-images">${urls.map(url => `<a class="tile-item" href="${url}"></a>`).join('')}</div>`)
}

const images = 'https://img.example.test'

it('本地 NFO 和在线资料都保留七位演员，只加载前三位有效演员的头像', async () => {
  const names = ['林夏', '陈远', '沈青', '周遥', '李川', '温宁', '韩雪']
  const actors = names.map(name => `<actor><name>${name}</name><thumb>${name}.jpg</thumb></actor>`).join('')
  const nfo = local(`<movie><actor/><title>远星</title>${actors}</movie>`, [
    file('4', 'ABC-123.1080p-fanart.jpg'),
    ...names.map((name, i) => file(String(5 + i), `${name}.jpg`)),
  ])
  const online = setup({ online: true, sites: [db] })
  const links = names.map((name, i) => `<a><img alt="${name}" src="${images}/${i}.jpg"></a>`).join('')
  online.read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail([], `<div class="actors"><a></a>${links}</div>`))
  for (const { source, ctx } of [nfo, online]) {
    const result = await source.resolve(video, ctx)
    expect(result.meta.movie?.actors?.map(actor => actor.name)).toEqual(names)
    expect(result.portraits).toHaveLength(3)
    expect([...(result.meta.actorPortraits?.keys() ?? [])]).toEqual(['林夏', '陈远', '沈青'])
  }
})

it.each([0, 2, 7])('索引 %i 处混入头像，保留原顺序和完整图集', async (index) => {
  const { source, read, ctx } = setup({ online: true })
  const stills = ['b', 'a', 'c', 'd', 'e', 'f', 'g'].map(name => `${images}/${name}.jpg`)
  const urls = [...stills]
  urls.splice(index, 0, `${images}/avatars/actor.jpg`)
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail(urls))
  const result = await source.resolve(video, ctx)
  expect(result.stills.map(item => item.id)).toEqual(stills.map(url => `JavDB:${url}`))
  expect(read).toHaveBeenCalledTimes(2)
})

it('头像不混入图集，海报与剧照各自去重尺寸变体', async () => {
  const { source, read, ctx } = setup({ online: true })
  const extra = `<div class="actors"><a><img alt="甲" src="${images}/person.jpg"></a><a><img alt="乙" src="https://other.example.test/person.jpg"></a></div><img class="video-cover" src="${images}/poster.jpg">`
  const urls = ['poster-large', 'scene', 'scene-300x200', 'poster', 'people/Actors/person-small', 'actress/person'].map(path => `${images}/${path}.jpg`)
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail(urls, extra))
  const result = await source.resolve(video, ctx)
  expect(result.portraits?.map(image => image.id)).toEqual([`JavDB:${images}/person.jpg`])
  expect(result.poster?.id).toBe(`JavDB:${images}/poster.jpg`)
  expect(result.stills.map(item => item.id)).toEqual([`JavDB:${images}/scene.jpg`])
  expect(read).toHaveBeenCalledTimes(2)
})

it('封面和候选均为头像时保留资料并确认无图', async () => {
  const { source, read, ctx } = setup({ online: true, sites: [db] })
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail(
    [`${images}/actor/person.jpg`],
    `<img class="video-cover" src="${images}/avatar/person.jpg">`,
  ))
  const result = await source.resolve(video, ctx)
  expect(result.confirmed).toBe(true)
  expect(result.meta.movie?.title).toBe('站点标题')
  expect(result.poster).toBeUndefined()
  expect(result.stills).toEqual([])
  expect(read).toHaveBeenCalledTimes(2)
})

it.each([
  'https://unknown.example.test/avatars/person.jpg',
  'http://img.example.test/avatars/person.jpg',
  'https://user:pass@img.example.test/avatars/person.jpg',
  `${images}/avatars/person.jpg?next=/other`,
  `${images}/avatars/person.jpg#other`,
  `${images}/avatars/person.svg`,
])('头像路径不能绕过图床和 URL 校验，跳过 %s 并保留已匹配资料与合规剧照', async (url) => {
  const { source, read, ctx } = setup({ online: true })
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail([`${images}/scene.jpg`, url]))
  const result = await source.resolve(video, ctx)
  expect(result.confirmed).toBe(true)
  expect(result.meta.status).toBe('ready')
  expect(result.meta.movie?.title).toBe('站点标题')
  expect(result.stills.map(item => item.id)).toEqual([`JavDB:${images}/scene.jpg`])
  expect(read).toHaveBeenCalledTimes(2)
})

it('匿名按编号精确查询、详情和获准图床，保留本地资料，确认坏图才继续', async () => {
  const { source, read, ctx } = local('<movie><title>本地标题</title></movie>')
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail([`${images}/sample.jpg`])).mockResolvedValueOnce(response('img'))
  const resolved = await source.resolve(video, ctx)
  expect(resolved.meta.movie?.title).toBe('本地标题')
  expect(resolved.stills).toHaveLength(1)
  await resolved.stills[0]!.load(ctx)
  const requests = read.mock.calls.slice(2).map(([req]) => req)
  expect(requests.map(req => req.url)).toEqual(['https://db.example.test/search?q=ABC-123', 'https://db.example.test/v/demo', 'https://img.example.test/sample.jpg'])
  for (const request of requests)
    expect(request.init).toEqual({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' })
  read.mockResolvedValueOnce(response('<div class="movie"><div class="info"><span class="header">識別碼:</span><span>ABC-123</span></div></div><div id="sample-waterfall"><a href="/s.jpg"></a><a href="/s-300x200.jpg"></a></div>'))
  const next = await source.resolve(video, { ...ctx, bad: new Set([resolved.stills[0]!.id]) })
  expect(next.stills.map(item => item.source)).toEqual(['JavBus'])
  expect(read.mock.calls[5]?.[0].url).toBe('https://bus.example.test/ABC-123')
})

it('编号多解、邻集不发起请求，单站站外详情或不完整查询报不可用，已匹配详情跳过跨域图床并保留文字', async () => {
  for (const name of ['ABC-123 DEF-456.mp4', 'ABC-123.S01E02.mp4']) {
    const { source, read, ctx } = setup({ online: true })
    expect((await source.resolve(file('1', name), ctx)).meta.status).toBe('ambiguous')
    expect(read).not.toHaveBeenCalled()
  }
  for (const answer of [search(hit + hit), search(hit.replace('/v/demo', '//bad.test/v/demo')), search(`${hit}<a rel="next">`)]) {
    const { source, read, ctx } = setup({ online: true, sites: [db] })
    read.mockResolvedValueOnce(answer)
    expect((await source.resolve(video, ctx)).confirmed).toBe(false)
    expect(read.mock.calls.every(([request]) => request.url.startsWith(db.origin))).toBe(true)
  }
  const { source, read, ctx } = setup({ online: true })
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail(['https://bad.test/s.jpg']))
  const matched = await source.resolve(video, ctx)
  expect(matched.confirmed).toBe(true)
  expect(matched.meta.movie?.title).toBe('站点标题')
  expect(matched.stills).toEqual([])
  expect(read.mock.calls.every(([request]) => request.url.startsWith(db.origin))).toBe(true)
})

it('429 至少等待 30 秒，手动重试合并，响应超长不判无图', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [db] })
  read.mockRejectedValueOnce({ status: 429 }).mockRejectedValueOnce({ code: 'length' })
  expect((await source.resolve(video, ctx)).meta.retryAt).toBe(Date.now() + 30000)
  await vi.advanceTimersByTimeAsync(29999)
  await source.resolve(video, { ...ctx, retry: true })
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  const retry = () => source.resolve(video, { ...ctx, retry: true })
  const results = await Promise.all([retry(), retry()])
  expect(results[0].status).toBe('unavailable')
  expect(results[0].confirmed).toBe(false)
  expect(read).toHaveBeenCalledTimes(2)
})

it('单源预算（3.5s）与单条硬超时（5s）在主动暂停时不计，恢复后按剩余预算中止', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [db] })
  let signal: AbortSignal | undefined
  read.mockImplementation((request: GalleryRequest) => {
    signal = request.signal
    return new Promise(() => {})
  })
  const pending = source.resolve(video, ctx)
  source.pause(true)
  await vi.advanceTimersByTimeAsync(9000)
  source.pause(false)
  await vi.advanceTimersByTimeAsync(3499)
  expect(signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(signal?.aborted).toBe(true)
  expect((await pending).meta.status).toBe('unavailable')
  expect(read).toHaveBeenCalledTimes(1)
})

it('旧行退出后新查询仍合并，真实限流跨取消保留', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [db] })
  const row = new AbortController()
  let fail!: () => void
  const barrier = new Promise<void>(resolve => fail = resolve)
  read.mockImplementationOnce(() => new Promise(() => {}))
    .mockImplementationOnce(async () => {
      await barrier
      return { ...response(''), status: 429 }
    })
  const first = source.resolve(video, { ...ctx, signal: row.signal })
  row.abort()
  const next = source.resolve(video, ctx)
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const joined = source.resolve(video, ctx)
  fail()
  for (const result of await Promise.all([next, joined]))
    expect(result.meta.retryAt).toBe(Date.now() + 30000)
  expect(read).toHaveBeenCalledTimes(2)
})

it('手动重试期间反复切换视图仍共用五秒行硬时限', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [db] })
  read.mockRejectedValueOnce(new Error('暂时不可用')).mockImplementation(() => new Promise(() => {}))
  expect((await source.resolve(video, ctx)).status).toBe('unavailable')
  await vi.advanceTimersByTimeAsync(15000)
  let row = new AbortController()
  const retry = () => source.resolve(video, { ...ctx, retry: true, signal: row.signal })
  let pending = retry()
  for (let i = 0; i < 2; i++) {
    await vi.advanceTimersByTimeAsync(2000)
    row.abort()
    row = new AbortController()
    const next = retry()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    pending = next
  }
  await vi.advanceTimersByTimeAsync(999)
  expect(read.mock.calls[3]?.[0].signal?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(read.mock.calls[3]?.[0].signal?.aborted).toBe(true)
  expect((await pending).status).toBe('unavailable')
})

it('同一轮切换视图继续共享未完成目录，撤权同时中止接替行和目录', async () => {
  const { source, read, controller, ctx } = setup({ nfo: true })
  const row = new AbortController()
  read.mockImplementation(() => new Promise(() => {}))
  const first = source.resolve(video, { ...ctx, signal: row.signal })
  row.abort()
  const next = source.resolve(video, ctx)
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const cancelledBeforeRevocation = read.mock.calls[0]?.[0].signal?.aborted
  controller.abort()
  await expect(next).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancelledBeforeRevocation).toBe(false)
  expect(read.mock.calls[0]?.[0].signal?.aborted).toBe(true)
  expect(read).toHaveBeenCalledOnce()
})

it('共享目录最后一行撤销才中止，撤权拦截旧结果', async () => {
  const { source, read, controller, ctx } = setup({ nfo: true, online: true })
  const row = new AbortController()
  read.mockImplementation(() => new Promise(() => {}))
  const one = source.resolve(video, { ...ctx, signal: row.signal })
  const two = source.resolve(other, ctx)
  row.abort()
  await expect(one).rejects.toMatchObject({ name: 'AbortError' })
  expect(read.mock.calls[0]?.[0].signal?.aborted).toBe(false)
  controller.abort()
  await expect(two).rejects.toMatchObject({ name: 'AbortError' })
  expect(read.mock.calls[0]?.[0].signal?.aborted).toBe(true)
  expect(read).toHaveBeenCalledTimes(1)
})

it('目录和行在五秒硬时限内收敛，大目录未查全时并行 600ms 本地优先窗口立即吐出在线结果', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ nfo: true, online: true, sites: [db] }, [video, other], 602, { localNfoWindowMs: 600 })
  read.mockImplementation((request) => {
    if (request.kind === 'directory')
      return new Promise(() => {})
    if (request.url.includes('/search?'))
      return Promise.resolve(search(hit))
    return Promise.resolve(detail([`${images}/scene.jpg`]))
  })
  const pending = source.resolve(video, ctx)
  await vi.advanceTimersByTimeAsync(600)
  const resolved = await pending
  expect(resolved.confirmed).toBe(true)
  expect(resolved.meta.source).toBe('JavDB')
  expect(resolved.meta.movie?.title).toBe('站点标题')
})

it('确认无编号可补帧，完成的查询滚动返回不再查站', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true })
  expect((await source.resolve(file('5', '周末.1080p.mp4'), ctx)).confirmed).toBe(true)
  expect(read).not.toHaveBeenCalled()
  read.mockResolvedValueOnce(search(hit)).mockResolvedValueOnce(detail([`${images}/scene.jpg`]))
  expect((await source.resolve(video, ctx)).stills).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(15000)
  expect((await source.resolve(video, ctx)).stills).toHaveLength(1)
  expect(read).toHaveBeenCalledTimes(2)
})

it('同体系编号冲突、季集错位或 NFO 内含不同编号均不可代发', async () => {
  for (const xml of [
    '<movie><uniqueid type="imdb">1</uniqueid><uniqueid type="imdb">2</uniqueid></movie>',
    '<movie><uniqueid type="jav">DEF-456</uniqueid></movie>',
    '<episodedetails><season>1</season><episode>2</episode></episodedetails>',
  ]) {
    const { source, ctx, read } = local(xml)
    expect((await source.resolve(video, ctx)).meta.status).toBe('ambiguous')
    expect(read).toHaveBeenCalledTimes(2)
  }
})

it('主动暂停时跨过共享目录等待，后续请求等恢复，撤权时取消等待', async () => {
  const one = setup({ nfo: true })
  one.read.mockResolvedValue(page([video]))
  one.source.pause(true)
  const result = one.source.resolve(video, one.ctx)
  expect(one.read).not.toHaveBeenCalled()
  one.source.pause(false)
  expect((await result).confirmed).toBe(true)
  expect(one.read).toHaveBeenCalledTimes(1)

  const two = setup({ nfo: true })
  two.source.pause(true)
  const pending = two.source.resolve(video, two.ctx)
  two.controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(two.read).not.toHaveBeenCalled()
})

const busPage = `<div class="container"><h3>ABC-123 远星</h3>
<div class="movie"><div class="info"><span class="header">識別碼:</span><span>ABC-123</span></div></div></div>`

it('javBus 编号命中但没有剧照也不查 JavDB，重复解析复用结果', async () => {
  const { source, read, ctx } = setup({ online: true, sites: [bus, db] })
  read.mockResolvedValueOnce(response(busPage))
  const result = await source.resolve(video, ctx)
  expect(result.meta.source).toBe('JavBus')
  expect(result.meta.movie).toMatchObject({ title: '远星' })
  expect((await source.resolve(video, ctx)).confirmed).toBe(true)
  expect(read.mock.calls.map(([req]) => req.url)).toEqual(['https://bus.example.test/ABC-123'])
})

it.each([404, 200])('javBus 明确未收录（%i）后才顺序查询 JavDB', async (status) => {
  const { source, read, ctx } = setup({ online: true, sites: [bus, db] })
  read.mockResolvedValueOnce({ ...response('<div class="error-page"></div>'), status })
    .mockResolvedValueOnce(search(hit))
    .mockResolvedValueOnce(detail([]))
  expect((await source.resolve(video, ctx)).meta.source).toBe('JavDB')
  expect(read.mock.calls.map(([req]) => req.url)).toEqual([
    'https://bus.example.test/ABC-123',
    'https://db.example.test/search?q=ABC-123',
    'https://db.example.test/v/demo',
  ])
})

it('javBus 限流自动熔断并切源 JavDB，冷却期间其他行 0ms 跳过 JavBus', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [bus, db] })
  read.mockRejectedValueOnce({ status: 429, retryAfter: '60' })
    .mockResolvedValueOnce(search(hit))
    .mockResolvedValueOnce(detail([]))
    .mockResolvedValueOnce(search('<div class="item"><a href="/v/two"><span class="uid">DEF-456</span></a></div>'))
    .mockResolvedValueOnce(response(`<div class="panel-block"><strong>番号:</strong><span class="value">DEF-456</span></div><strong class="current-title">次站命中</strong>`))
  const first = await source.resolve(video, ctx)
  expect(first.confirmed).toBe(true)
  expect(first.meta.source).toBe('JavDB')
  const second = await source.resolve(other, ctx)
  expect(second.confirmed).toBe(true)
  expect(second.meta.source).toBe('JavDB')
  expect(read.mock.calls.filter(([req]) => req.url.startsWith(bus.origin))).toHaveLength(1)
})

it('在线详情和配图共用匿名脚本请求，限流不再转用页面请求', async () => {
  const { GalleryPool } = await import('../../media/read')
  const { GMRequestInstance } = await import('@/utils/request/gmRequest')
  const get = vi.spyOn(GMRequestInstance, 'get')
  const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('CORS'))
  try {
    const pool = new GalleryPool()
    const { source, ctx } = setup({ online: true, sites: [bus] })
    ctx.read.mockImplementation(req => pool.read(req, '1', ctx.signal))
    get.mockResolvedValueOnce(new Response(`${busPage}<div id="sample-waterfall"><a href="/scene.jpg"></a></div>`))
      .mockResolvedValueOnce(new Response('image'))
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '60' } }))
    const result = await source.resolve(video, ctx)
    expect(result.meta.movie?.title).toBe('远星')
    expect((await result.stills[0]!.load(ctx))?.size).toBe(5)
    expect((await source.resolve(other, ctx)).status).toBe('unavailable')
    expect(get.mock.calls.map(([url]) => url)).toEqual([`${bus.origin}/ABC-123`, `${bus.origin}/scene.jpg`, `${bus.origin}/DEF-456`])
    expect(get.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'manual',
      responseType: 'arraybuffer',
      maxResponseBytes: 1024 * 1024,
    })
    expect(get.mock.calls[1]?.[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      responseType: 'arraybuffer',
    })
    expect(fetcher).not.toHaveBeenCalled()
  }
  finally {
    get.mockRestore()
    fetcher.mockRestore()
  }
})

it('区分未收录、编号不符、HTTP 和未知请求失败，重置后不沿用旧错误', async () => {
  const { source, read, ctx } = setup({ online: true, sites: [bus] })
  read.mockRejectedValueOnce(new Error('https://private.example.test/secret'))
    .mockResolvedValueOnce({ ...response(''), status: 503 })
    .mockResolvedValueOnce(response(busPage.replace(/ABC-123/g, 'ABC-999')))
    .mockResolvedValueOnce({ ...response(''), status: 404 })
  const retry = () => source.resolve(video, { ...ctx, retry: true })
  const first = await source.resolve(video, ctx)
  expect(first.meta.detail).toMatch(/JavBus.*请求失败/)
  expect(first.meta.detail).not.toMatch(/private|secret|HTTP/)
  expect((await retry()).meta.detail).toMatch(/JavBus.*HTTP 503/)
  expect((await retry()).meta.detail).toMatch(/JavBus.*编号/)
  const missing = await retry()
  expect(missing.meta.detail).toBeUndefined()
  expect(missing.confirmed).toBe(true)
})

it('重置未查全目录可以重新读取，别的行仍保留各自的状态', async () => {
  const { source, read, ctx } = setup({ nfo: true })
  read.mockResolvedValueOnce(page([video], 2)).mockResolvedValueOnce(page([video, other]))
  expect((await source.resolve(video, ctx)).meta.status).toBe('incomplete')
  expect((await source.resolve(other, ctx)).meta.status).toBe('incomplete')
  expect((await source.resolve(video, { ...ctx, retry: true })).confirmed).toBe(true)
  expect((await source.resolve(other, ctx)).meta.status).toBe('incomplete')
  expect(read).toHaveBeenCalledTimes(2)
})

function redirectResponse(status: number, location?: string) {
  const headers = new Headers()
  if (location !== undefined)
    headers.set('location', location)
  return { status, headers, bytes: new Uint8Array() }
}

it.each([302, 301])('javBus 确认同源验证重定向（%i）时不误报网络错、15 分钟冷却期内 0ms 跳过，期满可单项重置恢复', async (status) => {
  vi.useFakeTimers()
  const verification = createOriginVerificationState()
  const controller = new AbortController()
  const permission = { uid: '101', signal: controller.signal, revision: 1, revoked: false, preferences: { nfo: false, online: true, sites: [bus] } }
  const firstDir = createGallerySources({ cid: '42', permission, verification, rateLimiter: zeroDelayLimiter() })
  const read = vi.fn<GalleryRead>()
  const ctx = { read, signal: new AbortController().signal }
  const verifyUrl = `${bus.origin}/doc/driver-verify?referer=${encodeURIComponent(`${bus.origin}/ABC-123`)}`
  read.mockResolvedValueOnce(redirectResponse(status, verifyUrl)).mockResolvedValueOnce(response(busPage))

  const [first, second] = await Promise.all([firstDir.resolve(video, ctx), firstDir.resolve(other, ctx)])
  expect(first.confirmed).toBe(false)
  expect(first.meta.status).toBe('unavailable')
  expect(first.meta.detail).toMatch(/JavBus.*验证/)
  expect(first.meta.detail).not.toMatch(/driver-verify|网络|脚本管理器/)
  const retryAt = Date.now() + 15 * 60_000
  expect(first.meta.retryAt).toBe(retryAt)
  expect(second.meta.detail).toMatch(/JavBus.*验证/)
  expect(second.meta.retryAt).toBe(retryAt)
  expect(read).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(15 * 60_000 - 1)
  await firstDir.resolve(video, { ...ctx, retry: true })
  expect(read).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(1)
  const secondDir = createGallerySources({ cid: '43', permission, verification, rateLimiter: zeroDelayLimiter() })
  const third = await secondDir.resolve({ ...file('3', 'GHI-789.mp4'), cid: '43' }, ctx)
  expect(third.meta.detail).toMatch(/JavBus.*验证/)
  expect(third.meta.retryAt).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(1)

  const recovered = await firstDir.resolve(video, { ...ctx, retry: true })
  expect(recovered.confirmed).toBe(true)
  expect(recovered.meta.source).toBe('JavBus')
  expect(recovered.meta.movie).toMatchObject({ title: '远星' })
  expect(read).toHaveBeenCalledTimes(2)
  expect(verification.blocked.size).toBe(0)
})

it.each([
  ['缺少 Location', redirectResponse(302)],
  ['跨域验证路径', redirectResponse(302, 'https://evil.example.test/doc/driver-verify')],
  ['非验证路径', redirectResponse(302, `${bus.origin}/other`)],
])('javBus 单站未确认重定向（%s）时不误报验证且给出脱敏重定向说明', async (_label, answer) => {
  const { source, read, ctx } = setup({ online: true, sites: [bus] })
  read.mockResolvedValueOnce(answer)
  const result = await source.resolve(video, ctx)
  expect(result.confirmed).toBe(false)
  expect(result.meta.detail).toMatch(/JavBus.*重定向/)
  expect(result.meta.detail).not.toMatch(/验证|evil\.example/)
  expect(read).toHaveBeenCalledTimes(1)
})

it('javBus 确认验证阻塞时，仅在已授权的其他来源中按顺序补充且不记作 JavBus 成功', async () => {
  vi.useFakeTimers()
  const { source, read, ctx } = setup({ online: true, sites: [bus, db] })
  const verifyUrl = `${bus.origin}/en/doc/driver-verify`
  read.mockResolvedValueOnce(redirectResponse(302, verifyUrl))
    .mockResolvedValueOnce(search(hit))
    .mockResolvedValueOnce(detail([`${images}/scene.jpg`]))
    .mockResolvedValueOnce(search('<div class="item"><a href="/v/two"><span class="uid">DEF-456</span></a></div>'))
    .mockResolvedValueOnce(response(`<div class="panel-block"><strong>番号:</strong><span class="value">DEF-456</span></div><strong class="current-title">次站标题</strong>`))

  const first = await source.resolve(video, ctx)
  expect(first.confirmed).toBe(true)
  expect(first.meta.source).toBe('JavDB')
  expect(first.meta.movie).toMatchObject({ title: '站点标题' })
  expect(first.meta.source).not.toBe('JavBus')

  const second = await source.resolve(other, ctx)
  expect(second.confirmed).toBe(true)
  expect(second.meta.source).toBe('JavDB')
  expect(second.meta.movie).toMatchObject({ title: '次站标题' })
  expect(read.mock.calls.filter(([req]) => req.url.startsWith(bus.origin))).toHaveLength(1)
})

it('javBus 验证阻塞且备选来源未收录或出错时保留本地资料与真实失败状态', async () => {
  vi.useFakeTimers()
  const xml = '<movie><title>本地标题</title></movie>'
  const nfo = file('3', 'aBc-123.1080p.NFO', text.encode(xml).length)
  const both = setup({ nfo: true, online: true, sites: [bus, db] }, [video, nfo, other])
  both.read.mockResolvedValueOnce(response({ state: true, file_url: 'https://dl.115cdn.net/example' }))
    .mockResolvedValueOnce(response(xml))
    .mockResolvedValueOnce(redirectResponse(302, `${bus.origin}/doc/driver-verify`))
    .mockResolvedValueOnce(search(''))
  const missed = await both.source.resolve(video, both.ctx)
  expect(missed.confirmed).toBe(false)
  expect(missed.meta.source).toBe('NFO')
  expect(missed.meta.movie).toMatchObject({ title: '本地标题' })
  expect(missed.meta.detail).toMatch(/JavBus.*验证/)

  both.read.mockResolvedValueOnce({ ...response(''), status: 503 })
    .mockResolvedValueOnce(search('<div class="item"><a href="/v/two"><span class="uid">DEF-456</span></a></div>'))
    .mockResolvedValueOnce(response(`<div class="panel-block"><strong>番号:</strong><span class="value">DEF-456</span></div><strong class="current-title">重试命中</strong>`))
  const failedFallback = await both.source.resolve(other, both.ctx)
  expect(failedFallback.meta.detail).toMatch(/JavDB.*HTTP 503/)
  await vi.advanceTimersByTimeAsync(1000)
  const retriedFallback = await both.source.resolve(other, { ...both.ctx, retry: true })
  expect(retriedFallback.confirmed).toBe(true)
  expect(retriedFallback.meta.source).toBe('JavDB')
  expect(retriedFallback.meta.movie).toMatchObject({ title: '重试命中' })
  expect(both.read.mock.calls.filter(([req]) => req.url.startsWith(bus.origin))).toHaveLength(1)
})

it('javBus 编号已确认时，跳过不合规封面与剧照并保留文字、合规图片且不查备选站', async () => {
  const mixed = `${busPage}
    <div class="bigImage"><img src="/pics/cover/ok_b.jpg"></div>
    <div class="star-box"><a title="星野晴">星野晴</a></div>
    <div id="sample-waterfall">
      <a href="/pics/sample/1.jpg"></a>
      <a href="https://cdn.other.test/2.jpg"></a>
      <a href="/pics/sample/3.jpg?v=1"></a>
      <a></a>
      <a href="http://[invalid"></a>
      <a href="https://cdn.other.test/4.jpg"><img src="/pics/sample/4.jpg"></a>
    </div>`
  const one = setup({ online: true, sites: [bus, db] })
  one.read.mockResolvedValueOnce(response(mixed))
  const first = await one.source.resolve(video, one.ctx)
  expect(first.confirmed).toBe(true)
  expect(first.meta.detail).toBeUndefined()
  expect(first.meta.source).toBe('JavBus')
  expect(first.meta.movie).toMatchObject({ title: '远星', actors: [{ name: '星野晴' }] })
  expect(first.poster?.id).toBe(`JavBus:${bus.origin}/pics/cover/ok_b.jpg`)
  expect(first.stills.map(item => item.id)).toEqual([
    `JavBus:${bus.origin}/pics/sample/1.jpg`,
    `JavBus:${bus.origin}/pics/sample/4.jpg`,
  ])
  expect(one.read).toHaveBeenCalledTimes(1)

  const externalOnly = `${busPage}
    <div class="bigImage"><img src="https://cdn.other.test/cover.jpg"></div>
    <div id="sample-waterfall"><a href="https://cdn.other.test/still.jpg"></a></div>`
  const two = setup({ online: true, sites: [bus, db] })
  two.read.mockResolvedValueOnce(response(externalOnly))
  const second = await two.source.resolve(video, two.ctx)
  expect(second.confirmed).toBe(true)
  expect(second.meta.detail).toBeUndefined()
  expect(second.meta.source).toBe('JavBus')
  expect(second.meta.movie).toMatchObject({ title: '远星' })
  expect(second.poster).toBeUndefined()
  expect(second.stills).toEqual([])
  expect(two.read).toHaveBeenCalledTimes(1)

  const mismatched = `${busPage.replace('>ABC-123<', '>OTHER-999<')}<div class="bigImage"><img src="/pics/cover/ok_b.jpg"></div>`
  const three = setup({ online: true, sites: [bus, db] })
  three.read.mockResolvedValueOnce(response(mismatched))
  const third = await three.source.resolve(video, three.ctx)
  expect(third.confirmed).toBe(false)
  expect(third.meta.status).toBe('ambiguous')
  expect(third.meta.movie).toBeUndefined()
  expect(third.poster).toBeUndefined()
  expect(third.stills).toEqual([])
})

it('来源配置异常、超长响应与不可信网盘下载域名给出明确原因且不泄露地址', async () => {
  const badOrigin = setup({ online: true, sites: [{ name: 'JavBus', origin: 'http://insecure.example.test', images: ['http://insecure.example.test'] }] })
  const invalidSite = await badOrigin.source.resolve(video, badOrigin.ctx)
  expect(invalidSite.confirmed).toBe(false)
  expect(invalidSite.meta.detail).toBe('JavBus · 来源地址无效，仅支持标准 HTTPS 主站地址')
  expect(badOrigin.read).not.toHaveBeenCalled()

  const oversized = setup({ online: true, sites: [bus] })
  oversized.read.mockResolvedValueOnce({ status: 200, headers: new Headers(), bytes: new Uint8Array(1024 * 1024 + 1) })
  const tooLarge = await oversized.source.resolve(video, oversized.ctx)
  expect(tooLarge.confirmed).toBe(false)
  expect(tooLarge.meta.detail).toBe('JavBus · 返回内容的大小不符合要求')

  const badDownload = setup({ nfo: true }, [video, file('4', 'movie.nfo')])
  badDownload.read.mockResolvedValueOnce(response({ state: true, file_url: 'https://evil.example.test/secret.nfo' }))
  const untrusted = await badDownload.source.resolve(video, badDownload.ctx)
  expect(untrusted.confirmed).toBe(false)
  expect(untrusted.meta.detail).toBe('NFO · 本地资料下载地址不在受信任的网盘分发域名')
  expect(untrusted.meta.detail).not.toMatch(/evil\.example|secret/)
})

it('在线配图标记 online 为真、本地 NFO 配图标记为假，且 JavBus 详情页真实 403 仍报不可用并允许重试', async () => {
  const localHit = local('<movie><title>本地片名</title></movie>', [file('5', 'ABC-123.1080p-fanart.jpg', 100)])
  const localRes = await localHit.source.resolve(video, localHit.ctx)
  expect(localRes.stills[0]?.online).toBe(false)

  const busHit = setup({ online: true, sites: [bus] })
  busHit.read
    .mockResolvedValueOnce({ status: 403, headers: new Headers(), bytes: new Uint8Array() })
    .mockResolvedValueOnce(response('<div class="container"><h3>ABC-123 远星</h3><div class="movie"><a class="bigImage"><img src="/pics/cover/ok_b.jpg"></a><div class="info"><span class="header">識別碼:</span><span>ABC-123</span></div></div><div id="sample-waterfall"><a href="/pics/sample/1.jpg"></a></div></div>'))
  const blocked = await busHit.source.resolve(video, busHit.ctx)
  expect(blocked.confirmed).toBe(false)
  expect(blocked.status).toBe('unavailable')
  expect(blocked.meta.detail).toBe('JavBus · 访问被拒绝（HTTP 403），请检查对应来源的访问权限')

  const retried = await busHit.source.resolve(video, { ...busHit.ctx, retry: true })
  expect(retried.confirmed).toBe(true)
  expect(retried.poster?.online).toBe(true)
  expect(retried.stills[0]?.online).toBe(true)
})
