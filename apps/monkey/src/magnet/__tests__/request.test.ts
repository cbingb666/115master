// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNullObject } from '../natives'
import { assertAllowedMagnetEndpoint, MagnetDirectRequest } from '../request'

const gmMocks = vi.hoisted(() => ({
  xhr: vi.fn(),
}))

vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_xmlhttpRequest: gmMocks.xhr,
}))

describe('magnet whitelisted direct requestor', () => {
  beforeEach(() => {
    gmMocks.xhr.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects non-whitelisted origins, paths, methods, destructive/global write endpoints, userinfo, and HPP account query params', async () => {
    const req = new MagnetDirectRequest()

    await expect(req.get('https://evil.example/files')).rejects.toThrow('非白名单')
    await expect(req.get('https://115.com/web/lixian/')).rejects.toThrow('非白名单')
    await expect(req.get('https://webapi.115.com/user/info')).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/files', { data: {} })).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/files/search', { data: {} })).rejects.toThrow('非白名单')
    await expect(req.get('https://webapi.115.com/files/add')).rejects.toThrow('非白名单')
    await expect(req.get('https://webapi.115.com/rb/delete')).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/rb/delete', { data: { 'pid': '0', 'fid[0]': '301' } })).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/files/batch_rename', { data: { 'files_new_name[301]': '新名称' } })).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/files/order', { data: { file_id: '0', user_order: 'file_name', user_asc: 1, fc_mix: 0 } })).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/rb/clean', { data: {} })).rejects.toThrow('非白名单')
    await expect(req.post('https://webapi.115.com/category/shortcut', { data: {} })).rejects.toThrow('非白名单')
    await expect(req.get('https://clouddownload.115.com/web/')).rejects.toThrow('非白名单')
    for (const query of ['ac=task_del&page=1', 'ac=task_lists&page=0', 'ac=task_lists&page=1&ac=add_task_urls', 'page=1&page=2&ac=task_lists', 'ac=task_lists&page=1&stat=1'])
      await expect(req.get(`https://clouddownload.115.com/web/?${query}`)).rejects.toThrow('非白名单')
    await expect(req.get('https://my.115.com/?ct=ajax&ac=other')).rejects.toThrow('非白名单')
    await expect(req.get('https://my.115.com/?ct=ajax&ct=login&ac=get_user_aq')).rejects.toThrow('非白名单')
    await expect(req.get('https://my.115.com/?ct=ajax&ac=get_user_aq&ac=evil')).rejects.toThrow('非白名单')
    await expect(req.get('https://user:pass@my.115.com/?ct=ajax&ac=get_user_aq')).rejects.toThrow('凭据')
    expect(gmMocks.xhr).not.toHaveBeenCalled()
  })

  it('allows all 10 whitelisted endpoints and forces 115 Origin/Referer headers', async () => {
    gmMocks.xhr.mockImplementation((details: { onload: (res: unknown) => void, url: string }) => {
      details.onload({
        status: 200,
        statusText: 'OK',
        finalUrl: details.url,
        responseText: '{"state":true}',
        responseHeaders: 'content-type: application/json',
      })
      return { abort: vi.fn() }
    })

    const req = new MagnetDirectRequest()
    await req.get('https://my.115.com/?ct=ajax&ac=get_user_aq', {
      headers: { Origin: 'https://leaked-third-party.test', Referer: 'https://leaked-third-party.test/secret' },
    })
    await req.get('https://webapi.115.com/files', { params: { cid: '0' } })
    await req.get('https://aps.115.com/natsort/files.php', { params: { cid: '0' } })
    await req.get('https://webapi.115.com/files/search', { params: { search_value: '电影' } })
    await req.get('https://webapi.115.com/category/shortcut', { params: { offset: 0, limit: 115 } })
    await req.get('https://webapi.115.com/category/get', { params: { aid: 1, cid: '301' } })
    await req.get('https://webapi.115.com/offine/downpath', { params: { limit: 1150 } })
    await req.post('https://webapi.115.com/files/add', { data: { pid: '0', cname: '新建目录' } })
    await req.post('https://clouddownload.115.com/web/', {
      data: { 'url[0]': 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', 'wp_path_id': '0', 'ac': 'add_task_urls' },
    })

    await req.get('https://clouddownload.115.com/web/?ac=task_lists&page=2')
    expect(gmMocks.xhr).toHaveBeenCalledTimes(10)
    for (const [details] of gmMocks.xhr.mock.calls) {
      expect(Object.getPrototypeOf(details)).toBeNull()
      expect(Object.getPrototypeOf(details.headers)).toBeNull()
      expect(details.anonymous).toBe(false)
      expect(details.redirect).toBe('error')
      expect(details.headers.Origin).toBe('https://115.com')
      expect(details.headers.Referer).toBe('https://115.com/')
    }

    const postDetails = gmMocks.xhr.mock.calls[8]![0]
    expect(typeof postDetails.data).toBe('string')
    expect(postDetails.data).toBe(
      'url%5B0%5D=magnet%3A%3Fxt%3Durn%3Abtih%3A0123456789abcdef0123456789abcdef01234567&wp_path_id=0&ac=add_task_urls',
    )
  })

  it('rejects 302 redirect via finalUrl mismatch (cross-origin and same-path query redirect) and rejects non-2xx HTTP status', async () => {
    const req = new MagnetDirectRequest()

    gmMocks.xhr.mockImplementationOnce((details: { onload: (res: unknown) => void }) => {
      details.onload({
        status: 200,
        finalUrl: 'https://passport.115.com/login',
        responseText: '<html>login</html>',
        responseHeaders: '',
      })
      return { abort: vi.fn() }
    })
    await expect(req.get('https://my.115.com/?ct=ajax&ac=get_user_aq')).rejects.toThrow('重定向')

    gmMocks.xhr.mockImplementationOnce((details: { onload: (res: unknown) => void }) => {
      details.onload({
        status: 200,
        finalUrl: 'https://my.115.com/?ct=login',
        responseText: '<html>login</html>',
        responseHeaders: '',
      })
      return { abort: vi.fn() }
    })
    await expect(req.get('https://my.115.com/?ct=ajax&ac=get_user_aq')).rejects.toThrow('重定向')

    gmMocks.xhr.mockImplementationOnce((details: { onload: (res: unknown) => void, url: string }) => {
      details.onload({
        status: 403,
        finalUrl: details.url,
        responseText: '{"state":false}',
        responseHeaders: '',
      })
      return { abort: vi.fn() }
    })
    await expect(req.get('https://webapi.115.com/offine/downpath?limit=1150')).rejects.toThrow('非 2xx')
  })

  it('locks response.text() and uses document-start captured JSON.parse even if page overrides globals', async () => {
    const req = new MagnetDirectRequest()
    gmMocks.xhr.mockImplementationOnce((details: { onload: (res: unknown) => void, url: string }) => {
      details.onload({
        status: 200,
        finalUrl: details.url,
        responseText: '{"state":true,"data":{"uid":12345}}',
        responseHeaders: 'content-type: application/json',
      })
      return { abort: vi.fn() }
    })

    const res = await req.get('https://my.115.com/?ct=ajax&ac=get_user_aq')
    const hijackJson = vi.spyOn(JSON, 'parse').mockImplementation(() => {
      throw new Error('hijacked json')
    })
    const hijackText = vi.spyOn(Response.prototype, 'text').mockImplementation(() => {
      throw new Error('hijacked text')
    })
    expect(await res.text()).toBe('{"state":true,"data":{"uid":12345}}')
    expect(await res.json()).toEqual({ state: true, data: { uid: 12345 } })
    expect(hijackJson).not.toHaveBeenCalled()
    expect(hijackText).not.toHaveBeenCalled()
    expect(Object.getPrototypeOf(createNullObject())).toBeNull()
    expect(() => assertAllowedMagnetEndpoint('GET', new URL('https://webapi.115.com/files'))).not.toThrow()
  })
})
