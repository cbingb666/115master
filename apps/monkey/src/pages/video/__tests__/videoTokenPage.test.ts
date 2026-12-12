// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://dl.115cdn.net/video/token"}

import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { videoTokenPage } from '..'

const manager = vi.hoisted(() => ({
  info: { scriptHandler: 'ScriptCat' },
  set: vi.fn(),
}))
vi.mock('$', () => ({ GM_info: manager.info, GM_cookie: { set: manager.set } }))

const origin = 'https://115.com'
const cookie = { name: 'demo_auth', value: 'sample+/=', expirationDate: 4102444800 }
const write = vi.spyOn(document, 'cookie', 'set')
const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {})

function send(data: unknown, source: Window | null = window.parent, from = origin) {
  window.dispatchEvent(new MessageEvent('message', {
    origin: from,
    source,
    data: { event: 'set-cookies', data },
  }))
}

beforeAll(() => videoTokenPage())
beforeEach(() => {
  manager.info.scriptHandler = 'ScriptCat'
  manager.set.mockReset()
  write.mockClear()
  post.mockClear()
})
afterEach(() => {
  document.cookie = 'demo_auth=; Domain=115cdn.net; Path=/; Max-Age=0'
})

it('脚本猫在 CDN 子页写入跨站播放所需的分区 Cookie，保留签名和有效期', () => {
  send(cookie)
  expect(manager.set).not.toHaveBeenCalled()
  expect(write).toHaveBeenCalledOnce()
  const attributes = write.mock.calls[0][0].split('; ')
  expect(attributes).toEqual(expect.arrayContaining([
    'demo_auth=sample+/=',
    'Domain=115cdn.net',
    'Path=/',
    'Secure',
    'SameSite=None',
    'Partitioned',
    'Expires=Fri, 01 Jan 2100 00:00:00 GMT',
  ]))
  expect(document.cookie).toContain('demo_auth=sample+/=')
  expect(post).toHaveBeenCalledWith({ event: 'set-cookies-callback', data: undefined }, origin)
})

it('浏览器忽略写入时不能报告授权成功', () => {
  write.mockImplementationOnce(() => {})
  send(cookie)
  expect(post).toHaveBeenCalledWith({ event: 'set-cookies-callback', data: '原画授权失败' }, origin)
})

it('只接受 115 父页的授权请求', () => {
  send(cookie, null)
  send(cookie, window.parent, 'https://example.org')
  expect(write).not.toHaveBeenCalled()
  expect(manager.set).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it.each([
  { name: 'other=demo' },
  { value: 'test; Domain=example.org' },
  { expirationDate: 1 },
  { expirationDate: Number.NaN },
])('拒绝无效的原画授权参数 %o', (invalid) => {
  send({ ...cookie, ...invalid })
  expect(write).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledWith({ event: 'set-cookies-callback', data: '原画授权失败' }, origin)
})

it('在 Tampermonkey 中继续使用 GM_cookie.set，并固定 CDN 授权范围', () => {
  manager.info.scriptHandler = 'Tampermonkey'
  send({ ...cookie, domain: '.example.org', path: '/other' })
  expect(manager.set).toHaveBeenCalledWith({
    ...cookie,
    domain: '.115cdn.net',
    path: '/',
    secure: true,
    sameSite: 'no_restriction',
  }, expect.any(Function))
  manager.set.mock.calls[0][1]()
  expect(post).toHaveBeenCalledWith({ event: 'set-cookies-callback', data: undefined }, origin)
})
