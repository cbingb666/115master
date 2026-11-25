import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { OfflineApiClient } from '../clients/offline/index.ts'
import { Crypto115 } from '../core/crypto.ts'

function createMockRequest(get = vi.fn(), post = vi.fn()): IRequest {
  return { get, post, request: vi.fn() }
}

function jsonResponse(data: unknown) {
  return Promise.resolve(new Response(JSON.stringify(data)))
}

function createClient(get = vi.fn(), post = vi.fn()) {
  const fetchRequest = createMockRequest(get, post)
  return {
    client: new OfflineApiClient({
      fetchRequest,
      proApiRequest: fetchRequest,
      crypto115: new Crypto115(),
    }),
    get,
    post,
  }
}

const SIGN = { uid: '123', sign: 'sign-abc', time: 1700000000 }

it('通过当前云下载路由解析种子，避开旧路由的 undefined action 响应', async () => {
  const fixture = { state: true, info_hash: 'hash', torrent_name: 'movie', torrent_filelist_web: [{ path: 'movie.mp4', size: 2048, wanted: 1 }] }
  const { client, get } = createClient(
    vi.fn().mockImplementation(() => jsonResponse(fixture)),
    vi.fn().mockImplementation(() => Promise.resolve(new Response('undefined action!'))),
  )
  const result = await client.postOfflineTorrent({ ...SIGN, pickcode: 'pc', sha1: 'sha' })
  expect(result.torrent_filelist_web).toEqual(fixture.torrent_filelist_web)
  expect(get).toHaveBeenCalledWith('https://clouddownload.115.com/web/', {
    params: { ac: 'torrent', sha1: 'sha' },
    credentials: 'include',
  })
})

it.each([9, 11, 12] as const)('passes server category %s through paginated task requests', async (stat) => {
  const { client, get } = createClient(vi.fn().mockImplementation(() => jsonResponse({ state: true, page: 2, count: 0, tasks: [] })))
  await client.getOfflineTaskLists({ page: 2, stat })
  expect(get).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
    params: { ac: 'task_lists', page: 2, stat },
    credentials: 'include',
  })
})

describe('offlineApiClient', () => {
  describe('getOfflineDownloadPath', () => {
    it('gets /offine/downpath on webapi with default limit', async () => {
      const { client, get } = createClient(
        vi.fn().mockImplementation(() => jsonResponse({
          state: true,
          data: [{ file_id: '2502978638394956106', file_name: '云下载' }],
        })),
      )

      const res = await client.getOfflineDownloadPath()

      expect(res.state).toBe(true)
      expect(res.data?.[0]?.file_name).toBe('云下载')
      expect(get.mock.calls[0][0]).toContain('webapi.115.com/offine/downpath')
      expect(get.mock.calls[0][1]).toEqual({ params: { limit: 1150 } })
    })
  })

  describe('postOfflineTaskLists', () => {
    it('posts to ac=task_lists with default page 1', async () => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation(() => jsonResponse({
          state: true,
          count: 1,
          quota: 99,
          page_count: 1,
          page: 1,
          page_row: 20,
          total: 1,
          tasks: [
            {
              info_hash: 'abc123',
              name: 'movie.mkv',
              size: 1024,
              url: 'magnet:?xt=urn:btih:abc123',
              file_id: '2502978638394956106',
              add_time: 1700000000,
              last_update: 1700000100,
              left_time: -1,
              peers: 0,
              percentDone: 100,
              rateDownload: 0,
              move: 1,
              status: 2,
            },
          ],
        })),
      )

      const res = await client.postOfflineTaskLists(SIGN)

      expect(res.state).toBe(true)
      expect(res.count).toBe(1)
      expect(res.tasks?.[0]?.info_hash).toBe('abc123')
      expect(res.tasks?.[0]?.percentDone).toBe(100)

      const url = post.mock.calls[0][0] as string
      const options = post.mock.calls[0][1] as { params: Record<string, unknown>, data: Record<string, unknown> }
      expect(url).toContain('115.com/web/lixian/')
      expect(options.params).toEqual({ ct: 'lixian', ac: 'task_lists' })
      expect(options.data.page).toBe(1)
      expect(options.data.sign).toBe(SIGN.sign)
    })

    it('respects the given page', async () => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation(() => jsonResponse({ state: true, count: 0, tasks: [] })),
      )

      await client.postOfflineTaskLists({ ...SIGN, page: 3 })

      const options = post.mock.calls[0][1] as { data: Record<string, unknown> }
      expect(options.data.page).toBe(3)
    })
  })

  describe('postOfflineAddUrl', () => {
    it.each([SIGN, {}])('通过当前云下载路由提交单条链接，兼容可选签名并保留目标目录：%j', async (sign) => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation((url, options) => url === 'https://clouddownload.115.com/web/' && options.data?.ac === 'add_task_url'
          ? jsonResponse({
              state: true,
              info_hash: 'abc123',
              url: 'magnet:?xt=urn:btih:abc123',
            })
          : Promise.resolve(new Response('undefined action!'))),
      )

      const res = await client.postOfflineAddUrl({
        ...sign,
        url: 'magnet:?xt=urn:btih:abc123',
        wp_path_id: '0',
      })

      expect(res.state).toBe(true)
      expect(res.info_hash).toBe('abc123')

      expect(post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
        data: { ...sign, ac: 'add_task_url', url: 'magnet:?xt=urn:btih:abc123', wp_path_id: '0' },
        credentials: 'include',
      })
    })
  })

  describe('postOfflineAddUrls', () => {
    it.each([SIGN, {}])('通过当前云下载路由批量提交链接，兼容可选签名并保留顺序、目录和逐项结果：%j', async (sign) => {
      const result = [
        { state: true, url: 'magnet:?xt=urn:btih:abc123' },
        { state: false, url: 'https://example.com/file', error_msg: '链接失效' },
      ]
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation((url, options) => url === 'https://clouddownload.115.com/web/' && options.data?.ac === 'add_task_urls'
          ? jsonResponse({ state: true, result })
          : Promise.resolve(new Response('undefined action!'))),
      )

      const res = await client.postOfflineAddUrls({
        ...sign,
        'url[0]': result[0]!.url,
        'url[1]': result[1]!.url,
        'wp_path_id': '42',
      })

      expect(res.state).toBe(true)
      expect(res.result).toEqual(result)
      expect(post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
        data: { ...sign, 'ac': 'add_task_urls', 'url[0]': result[0]!.url, 'url[1]': result[1]!.url, 'wp_path_id': '42' },
        credentials: 'include',
      })
    })
  })

  describe('postOfflineTorrent', () => {
    it('gets ac=torrent with sha1 through the legacy entry point', async () => {
      const { client, get } = createClient(
        vi.fn().mockImplementation(() => jsonResponse({
          state: true,
          info_hash: 'abc123',
          torrent_name: 'movie',
          file_size: 2048,
          file_count: 2,
          torrent_filelist_web: [
            { path: 'movie/a.mkv', size: 1024, wanted: 1 },
            { path: 'movie/b.srt', size: 1024, wanted: 0 },
          ],
        })),
      )

      const res = await client.postOfflineTorrent({
        ...SIGN,
        pickcode: 'pc123',
        sha1: 'sha123',
      })

      expect(res.state).toBe(true)
      expect(res.torrent_name).toBe('movie')
      expect(res.torrent_filelist_web).toHaveLength(2)
      expect(res.torrent_filelist_web?.[1]?.wanted).toBe(0)

      const options = get.mock.calls[0][1] as { params: Record<string, unknown>, data: Record<string, unknown> }
      expect(options.params).toEqual({ ac: 'torrent', sha1: 'sha123' })
    })
  })

  describe('postOfflineAddTaskBt', () => {
    it('posts to ac=add_task_bt with info_hash/wanted/savepath', async () => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation(() => jsonResponse({ state: true, info_hash: 'abc123' })),
      )

      const res = await client.postOfflineAddTaskBt({
        ...SIGN,
        info_hash: 'abc123',
        wanted: '0,2,3',
        savepath: 'movie',
      })

      expect(res.state).toBe(true)

      const options = post.mock.calls[0][1] as { params: Record<string, unknown>, data: Record<string, unknown> }
      expect(post.mock.calls[0][0]).toBe('https://clouddownload.115.com/web/')
      expect(options.data).toMatchObject({
        ac: 'add_task_bt',
        info_hash: 'abc123',
        wanted: '0,2,3',
        savepath: 'movie',
      })
    })
  })

  describe('postOfflineTaskDel', () => {
    it('removes tasks through the current cloud download endpoint without deleting saved files', async () => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation((url, options) => url === 'https://clouddownload.115.com/web/' && options.data.ac === 'task_del'
          ? jsonResponse({ state: true })
          : Promise.resolve(new Response('undefined action!'))),
      )

      const tasks = { 'hash[0]': 'abc123', 'hash[1]': 'def456', 'flag': 0 } as const
      await expect(client.postOfflineTaskDel(tasks)).resolves.toMatchObject({ state: true })
      expect(post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
        data: { ...tasks, ac: 'task_del' },
        credentials: 'include',
      })
    })
  })

  describe('postOfflineTaskClear', () => {
    it('posts to ac=task_clear with flag', async () => {
      const { client, post } = createClient(
        vi.fn(),
        vi.fn().mockImplementation(() => jsonResponse({ state: true })),
      )

      const res = await client.postOfflineTaskClear({ ...SIGN, flag: 1 })

      expect(res.state).toBe(true)

      const options = post.mock.calls[0][1] as { params: Record<string, unknown>, data: Record<string, unknown> }
      expect(options.params).toEqual({ ct: 'lixian', ac: 'task_clear' })
      expect(options.data.flag).toBe(1)
    })
  })
})

describe('种子解析契约', () => {
  it('拒绝成功响应中缺少路径的清单，避免提交错误的文件索引', async () => {
    const { client } = createClient(vi.fn().mockImplementation(() => jsonResponse({
      state: true,
      info_hash: 'hash',
      torrent_name: 'movie',
      torrent_filelist_web: [{ size: 1024, wanted: 1 }],
    })))
    await expect(client.postOfflineTorrent({ ...SIGN, pickcode: 'pc', sha1: 'sha' })).rejects.toMatchObject({ code: 2 })
  })
})

it('保留历史未选中标记及文件顺序，并将目标父目录与保存路径分别提交', async () => {
  const { client, post } = createClient(vi.fn().mockImplementation(() => jsonResponse({
    state: true,
    info_hash: 'hash',
    torrent_name: 'archive',
    torrent_filelist_web: [{ path: 'readme.txt', size: '12', wanted: '-1' }, { path: 'video.mp4', size: 2048, wanted: 1 }],
  })), vi.fn().mockImplementation(() => jsonResponse({ state: true })))
  const result = await client.postOfflineTorrent({ ...SIGN, pickcode: 'pc', sha1: 'sha' })
  expect(result.torrent_filelist_web).toEqual([{ path: 'readme.txt', size: 12, wanted: -1 }, { path: 'video.mp4', size: 2048, wanted: 1 }])
  await client.postOfflineAddTaskBt({ ...SIGN, info_hash: 'hash', wanted: '1', savepath: 'archive', wp_path_id: '42' })
  expect(post.mock.calls[0][1].data).toEqual({ ...SIGN, ac: 'add_task_bt', info_hash: 'hash', wanted: '1', savepath: 'archive', wp_path_id: '42' })
})

it('restarts a cloud task by hash at /web/', async () => {
  const { client, post } = createClient(vi.fn(), vi.fn().mockImplementation(() => jsonResponse({ state: true })))
  const result = await client.postOfflineTaskRestart({ info_hash: 'sample-failed-task' })
  expect(result.state).toBe(true)
  expect(post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
    data: { ac: 'restart', info_hash: 'sample-failed-task' },
    credentials: 'include',
  })
})

it('returns the server rejection message when a task cannot restart', async () => {
  const { client } = createClient(vi.fn(), vi.fn().mockImplementation(() => jsonResponse({ state: false, error_msg: '示例任务无法重试' })))
  await expect(client.postOfflineTaskRestart({ info_hash: 'sample-failed-task' })).resolves.toMatchObject({ state: false, message: '示例任务无法重试' })
})

it('sets action to verify when the server requires verification', async () => {
  const { client } = createClient(vi.fn(), vi.fn().mockImplementation(() => jsonResponse({ state: false, errcode: 911, error_msg: '示例：请先通过验证' })))
  await expect(client.postOfflineTaskRestart({ info_hash: 'sample-failed-task' })).rejects.toMatchObject({ action: 'verify', message: '示例：请先通过验证' })
})
