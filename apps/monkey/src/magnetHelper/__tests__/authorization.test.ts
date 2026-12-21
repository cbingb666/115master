import type { Permit } from '../channel'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { encoder, landing, lifetime, randomId, version } from '../channel'
import { receive, registerRevocation } from '../receiver'
import { listen } from '../transfer'

const mock = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  return {
    store,
    authorize: vi.fn(),
    menu: vi.fn(),
    message: vi.fn(),
    tabs: vi.fn(),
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
  GM_getTabs: mock.tabs,
  GM_registerMenuCommand: mock.menu,
}))
vi.mock('../authorize', () => ({ authorize: mock.authorize }))
vi.mock('../feedback', () => ({ toast: () => ({ success: mock.message, error: mock.message }) }))

let uid: number
let folder: string
let tasks: URLSearchParams[]
const grant = 'magnet.authorization.v3'
function permit(name = 'demo'): Permit {
  const raw = `magnet:?xt=urn:btih:${'af'.repeat(20)}&dn=${name}`
  return {
    raw,
    bytes: encoder.encode(raw).length,
    target: randomId(),
    id: randomId(),
    direct: !!mock.store.get(grant),
    documentTime: performance.timeOrigin,
    source: 'https://example.test',
    expires: Date.now() + lifetime,
  }
}
async function send(data = permit()) {
  return receive(data, data.id)
}

beforeEach(() => {
  mock.store.clear()
  mock.authorize.mockReset().mockResolvedValue(true)
  mock.menu.mockClear()
  mock.message.mockReset().mockReturnValue(() => {})
  mock.tabs.mockClear()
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
    expect(url).toBe('https://clouddownload.115.com/web/')
    expect(init.redirect).toBe('error')
    tasks.push(new URLSearchParams(String(init.body)))
    return Response.json({ state: true, result: [{ state: true }] })
  }))
})

afterEach(() => vi.unstubAllGlobals())

it('首次同意即提交，同一授权换页复用，撤销后重授，旧版配对无效', async () => {
  mock.store.set('magnet.pair.v1', { id: randomId(), key: randomId() })
  registerRevocation()
  expect(mock.store.has('magnet.pair.v1')).toBe(false)
  const first = permit()
  await send(first)
  expect(mock.authorize).toHaveBeenCalledExactlyOnceWith(first, '101', '测试目录', expect.any(AbortSignal))
  expect(Object.fromEntries(tasks[0]!)).toEqual({ 'url[0]': first.raw, 'wp_path_id': folder, 'ac': 'add_task_urls' })
  await send(permit('next'))
  expect(tasks).toHaveLength(2)
  expect(mock.authorize).toHaveBeenCalledTimes(1)
  await mock.menu.mock.calls[0]![1]()
  await send(permit('again'))
  expect(tasks).toHaveLength(3)
  expect(mock.authorize).toHaveBeenCalledTimes(2)
})

it.each(['cancel', 'hide', 'expired', 'login', 'change', 'missing', 'old', 'offsite'])('%s 时不保存授权、不提交', async (mode) => {
  const data = permit()
  if (mode === 'expired')
    data.expires = 0
  if (mode === 'login')
    uid = 0
  if (mode === 'missing' || mode === 'old')
    document.documentElement.dataset.masterMagnet = mode === 'missing' ? '' : '1'
  if (mode === 'offsite')
    location.href = 'https://example.test/'
  mock.authorize.mockImplementation(async () => {
    if (mode === 'hide')
      window.dispatchEvent(new Event('pagehide'))
    if (mode === 'change')
      folder = '303'
    return mode !== 'cancel'
  })
  await send(data)
  expect(mock.store.get(grant)).toBeFalsy()
  expect(tasks).toHaveLength(0)
  if (['missing', 'old', 'offsite', 'expired'].includes(mode))
    expect(fetch).not.toHaveBeenCalled()
})

it.each(['account', 'folder'])('%s 改变时旧授权作废，必须重新主动发起', async (change) => {
  await send()
  if (change === 'account')
    uid++
  else
    folder = '303'
  await send(permit('change'))
  expect(tasks).toHaveLength(1)
  expect(mock.store.get(grant)).toBeFalsy()
  await send(permit('change'))
  expect(mock.authorize).toHaveBeenCalledTimes(2)
  expect(tasks).toHaveLength(2)
})

it('两个标签与刷新重放同一请求只提交一次', async () => {
  await Promise.all([send(), send()])
  await send()
  expect(tasks).toHaveLength(1)
  expect(mock.authorize).toHaveBeenCalledTimes(1)
})

it('来自真实 opener 的网页消息不能替代管理器里的单次许可', () => {
  const opener = { postMessage: vi.fn() }
  Object.assign(window, { opener })
  const listener = vi.spyOn(window, 'addEventListener')
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming])
  const offer = permit()
  mock.tabs.mockImplementationOnce(callback => callback({}))
  listen()
  const message = listener.mock.calls.find(([type]) => type === 'message')![1] as EventListener
  message({ isTrusted: true, source: opener, origin: offer.source, data: { hello: offer.id, version, offer } } as unknown as MessageEvent)
  expect(opener.postMessage).toHaveBeenCalledOnce()
  expect(mock.tabs).not.toHaveBeenCalled()
  expect(mock.authorize).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('pagehide'))
  vi.restoreAllMocks()
})

it('过期授权提示或撤销后的后台请求不能弹确认、续投或取得授权', async () => {
  const request = { ...permit(), direct: true }
  expect(await send(request)).toBe('revoked')
  expect(mock.authorize).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  registerRevocation()
  expect(await send(permit('init'))).toBe('accepted')
  const pending = permit('other')
  await mock.menu.mock.calls[0]![1]()
  expect(await send(pending)).toBe('revoked')
  expect(mock.authorize).toHaveBeenCalledOnce()
  expect(tasks).toHaveLength(1)
})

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
