import type { Permit } from '../channel'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { directoryKey, encoder, landing, lifetime, randomId, version } from '../channel'
import { receive } from '../receiver'

const mock = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  return {
    store,
  }
})

vi.mock('$', () => ({
  GM: {
    getValue: async (key: string, fallback: unknown) => mock.store.get(key) ?? fallback,
    setValue: async (key: string, value: unknown) => mock.store.set(key, value),
    deleteValue: async (key: string) => mock.store.delete(key),
  },
  GM_info: { scriptHandler: 'ScriptCat', version: '1.5.2' },
  GM_addValueChangeListener: vi.fn(),
  GM_saveTab: vi.fn(),
}))

let uid: number
let folder: string
let tasks: URLSearchParams[]
function permit(name = 'demo') {
  const raw = `magnet:?xt=urn:btih:${'af'.repeat(20)}&dn=${name}`
  return {
    raw,
    bytes: encoder.encode(raw).length,
    target: randomId(),
    id: randomId(),
    kind: 'quick',
    documentTime: performance.timeOrigin,
    expires: Date.now() + lifetime,
  } satisfies Permit
}
async function send(data: Permit = permit()) {
  return receive(data, data.id)
}

beforeEach(() => {
  mock.store.clear()
  vi.stubGlobal('localStorage', { getItem: (key: string) => mock.store.get(key) ?? null })
  tasks = []
  uid = 101
  folder = '202'
  const page = new EventTarget()
  vi.stubGlobal('window', Object.assign(page, { top: page }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { documentElement: { dataset: { masterMagnet: String(version) } } }))
  vi.stubGlobal('location', new URL(landing))
  let busy = false
  vi.stubGlobal('navigator', {
    locks: {
      async request(_: string, _options: unknown, action: (lock: object | null) => Promise<string>) {
        if (busy)
          return action(null)
        busy = true
        try {
          return await action({})
        }
        finally {
          busy = false
        }
      },
    },
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (new URL(url).searchParams.get('ac') === 'get_user_aq')
      return Response.json({ state: !!uid, data: { uid } })
    if (new URL(url).pathname === '/offine/downpath')
      return Response.json({ state: true, data: [{ file_id: folder, file_name: '测试目录' }] })
    if (new URL(url).pathname === '/files') {
      const cid = new URL(url).searchParams.get('cid')
      return Response.json({ state: true, data: [{ cid: '303', fc: 0, n: '临时', pc: 'private' }], path: [{ cid: cid === '404' ? '0' : cid, name: '目标' }], count: 1 })
    }
    expect(url).toBe('https://clouddownload.115.com/web/')
    expect(init.redirect).toBe('error')
    tasks.push(new URLSearchParams(String(init.body)))
    return Response.json({ state: true, result: Array.from(tasks[tasks.length - 1]!.keys()).filter(key => key.startsWith('url')).map(() => ({ state: true })) })
  }))
})

afterEach(() => vi.unstubAllGlobals())

it('后台回执只返回状态码，不透出接口消息或链接；结果未知时不重试', async () => {
  await send(permit('initial'))
  const request = permit('unknown')
  const dispatch = fetch
  let calls = 0
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (options.method !== 'POST')
      return dispatch(url, options)
    calls++
    return Response.json({ state: true, message: request.raw })
  })
  expect(await send(request)).toBe('unknown')
  expect(await send(request)).toBe('unknown')
  expect(calls).toBe(1)
})

it('一键下载跟随云下载目录，临时选择与批量编辑不覆盖默认值', async () => {
  const first = permit()
  expect(await send(first)).toBe('accepted')
  expect(Object.fromEntries(tasks[0]!)).toEqual({ 'url[0]': first.raw, 'wp_path_id': folder, 'ac': 'add_task_urls' })
  const listing = await send({ ...permit(), kind: 'list', cid: '0', offset: 0 })
  expect(listing).toEqual({ uid: '101', path: [{ cid: '0', name: '全部文件' }], folders: [{ cid: '303', name: '临时' }], nextOffset: undefined })
  expect(tasks).toHaveLength(1)
  const urls = [permit('edited').raw, permit('second').raw]
  expect(await send({ ...permit(), kind: 'submit', uid: '101', cid: '303', urls })).toEqual({ accepted: 2, failed: [] })
  expect(Object.fromEntries(tasks[1]!)).toMatchObject({ 'url[0]': urls[0], 'url[1]': urls[1], 'wp_path_id': '303' })
  expect(await send(permit('edited'))).toBe('duplicate')
  folder = '606'
  expect(await send(permit('last'))).toBe('accepted')
  expect(tasks[2]?.get('wp_path_id')).toBe('606')
})

it('自定义按账号隔离，失效或目录响应回落到根目录时不提交', async () => {
  mock.store.set(directoryKey('101'), '404')
  expect(await send()).toBe('directory')
  mock.store.set(directoryKey('101'), '303')
  expect(await send()).toBe('accepted')
  uid = 102
  expect(await send()).toBe('accepted')
  expect(tasks.map(task => task.get('wp_path_id'))).toEqual(['303', folder])
  expect(await send({ ...permit(), kind: 'submit', uid: '101', cid: '303', urls: [permit('new').raw] })).toBe('account')
  expect(tasks).toHaveLength(2)
})

it.each(['login', 'change', 'hide', 'expired', 'missing', 'old', 'offsite'])('%s 时不提交', async (mode) => {
  const data = permit()
  if (mode === 'expired')
    data.expires = 0
  if (mode === 'login')
    uid = 0
  if (mode === 'missing' || mode === 'old')
    document.documentElement.dataset.masterMagnet = mode === 'missing' ? '' : '1'
  if (mode === 'offsite')
    location.href = 'https://example.test/'
  const dispatch = fetch
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (new URL(url).pathname === '/offine/downpath') {
      if (mode === 'change')
        uid++
      if (mode === 'hide')
        window.dispatchEvent(new Event('pagehide'))
    }
    return dispatch(url, options)
  })
  await send(data)
  expect(tasks).toHaveLength(0)
})

it('并发和重复交接只提交一次', async () => {
  await Promise.all([send(), send()])
  await send()
  expect(tasks).toHaveLength(1)
})

it('按 URL 对应乱序批量回执，失败项可重试，成功项防重', async () => {
  const urls = [permit('first').raw, permit('second').raw]
  const dispatch = fetch
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (options.method !== 'POST')
      return dispatch(url, options)
    return Response.json({ state: true, result: [{ state: false, url: urls[1] }, { state: true, url: urls[0] }] })
  })
  expect(await send({ ...permit(), kind: 'submit', uid: '101', cid: '0', urls })).toEqual({ accepted: 1, failed: [1] })
  vi.stubGlobal('fetch', dispatch)
  expect(await send(permit('first'))).toBe('duplicate')
  expect(await send(permit('second'))).toBe('accepted')
})

it('批量请求缺少账号、目录、有效链接或重复时拒绝提交', async () => {
  const data = { ...permit(), kind: 'submit', uid: '101', cid: '0', urls: [permit().raw] } as const
  for (const urls of [[], ['not a link'], [permit().raw, permit().raw]])
    expect(await send({ ...data, urls })).toBe('expired')
  expect(await send({ ...data, urls: [...data.urls], cid: '' })).toBe('expired')
  expect(await send({ ...data, urls: [...data.urls], uid: '' })).toBe('account')
  expect(tasks).toHaveLength(0)
})
