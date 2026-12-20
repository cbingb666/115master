import type { IRequest } from '@115master/shared'
import { Api, Crypto115, Drive115 } from '@115master/drive115'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createBusinessTools } from './index.ts'

function setup() {
  const response = async () => Response.json({ state: true })
  const request = {
    get: vi.fn<IRequest['get']>(response),
    post: vi.fn<IRequest['post']>(response),
    request: vi.fn<IRequest['request']>(response),
  }
  const drive = new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  const download = vi.fn(async () => ({ url: 'http://127.0.0.1:12345/download/example' }))
  const upload = vi.fn(async () => ({ state: true }))
  const context = { drive, download, upload, authorize: vi.fn(async () => ({})) }
  const tools = createBusinessTools(context)

  function tool(name: string) {
    const definition = tools.find(tool => tool.name === name)
    if (!definition)
      throw new Error(`Missing tool ${name}`)
    return definition
  }

  return { request, drive, download, upload, context, tools, tool }
}

const largeId = '9876543210987654321'

it('advertises unique tool names and JSON object inputs', () => {
  const { tools } = setup()
  expect(new Set(tools.map(tool => tool.name)).size).toBe(tools.length)
  for (const tool of tools) {
    expect(z.toJSONSchema(tool.inputSchema, { io: 'input' }).type).toBe('object')
  }
})

it('uses the current Drive115 instance after the session replaces it', async () => {
  const original = setup()
  const replacement = setup()
  original.context.drive = replacement.drive

  await original.tool('files_list').run({})
  await original.tool('video_info').run({ pickcode: 'fixture' })
  await original.tool('offline_tasks').run({})
  await original.tool('labels_list').run({})
  await original.tool('user_info').run({})

  expect(original.request.get).not.toHaveBeenCalled()
  expect(replacement.request.get).toHaveBeenCalledTimes(5)
})

it('keeps directory and file IDs as exact decimal strings across GET and batch POST', async () => {
  const { request, tool } = setup()
  await tool('trash_list').run({ cid: largeId })
  expect(request.get.mock.lastCall?.[1]?.params).toEqual({ aid: 7, cid: largeId, limit: 115, offset: 0 })

  await tool('files_rename').run({ entries: [{ id: largeId, name: 'renamed.txt' }] })
  expect(request.post.mock.lastCall?.[1]?.data).toEqual({ [`files_new_name[${largeId}]`]: 'renamed.txt' })

  await tool('files_trash').run({ pid: '0', ids: [largeId, '123'] })
  expect(request.post.mock.lastCall?.[1]?.data).toEqual({ 'pid': '0', 'fid[0]': largeId, 'fid[1]': '123' })
  expect(tool('files_trash')).toMatchObject({ readOnly: false, destructive: true, idempotent: false })
})

it('queries transcode candidates and submits only the selected acceleration mode and files', async () => {
  const { request, tool } = setup()
  const { signal } = new AbortController()
  const video = { pickcode: 'fixture', sha1: 'a'.repeat(40) }

  request.post.mockResolvedValueOnce(Response.json({ state: 1, count: 51, data: [largeId] }))
  await expect(tool('video_transcode_candidates').run({ pickcode: video.pickcode }, signal))
    .resolves
    .toMatchObject({ state: true, count: 51, data: [largeId] })
  expect(tool('video_transcode_candidates')).toMatchObject({ readOnly: true })
  expect(request.post.mock.lastCall).toEqual(['https://webapi.115.com/files/is_transcoded', expect.objectContaining({ data: { pick_code: video.pickcode }, signal })])

  await tool('video_transcode_accelerate').run(video, signal)
  expect(request.post.mock.lastCall).toEqual(['https://115.com/?ct=play&ac=push', expect.objectContaining({ data: { ...video, op: 'vip_push' }, signal })])

  await tool('video_transcode_accelerate_paid').run(video, signal)
  expect(request.post.mock.lastCall).toEqual(['https://115.com/?ct=play&ac=push', expect.objectContaining({ data: { ...video, op: 'pay_push' }, signal })])
  expect(tool('video_transcode_accelerate_paid')).toMatchObject({ readOnly: false, destructive: true, idempotent: false })

  await tool('video_transcode_accelerate_batch').run({ file_ids: [largeId, '123'] }, signal)
  expect(request.post.mock.lastCall).toEqual(['https://115.com/?ctl=play&ac=batch_push', expect.objectContaining({ data: { file_ids: `${largeId},123` }, signal })])
  expect(request.post).toHaveBeenCalledTimes(4)
  expect(request.get).not.toHaveBeenCalled()
})

it('rejects invalid transcode submissions before sending requests', async () => {
  const { request, tool } = setup()
  const batch = tool('video_transcode_accelerate_batch')
  await expect(batch.run({ file_ids: [] })).rejects.toThrow()
  await expect(batch.run({ file_ids: [123] })).rejects.toThrow()
  await expect(batch.run({ file_ids: Array.from({ length: 51 }, (_, index) => String(index + 1)) })).rejects.toThrow()
  await expect(tool('video_transcode_accelerate').run({ pickcode: 'fixture', sha1: 'invalid' })).rejects.toThrow()
  await expect(tool('video_transcode_accelerate').run({ pickcode: 'fixture', sha1: 'a'.repeat(40), op: 'pay_push' })).rejects.toThrow()
  expect(request.post).not.toHaveBeenCalled()
})

it('rejects invalid search and batch inputs before dispatch', async () => {
  const { request, tool } = setup()
  await expect(tool('files_search').run({ cid: '0', search_value: '' })).rejects.toThrow('Provide search_value')
  await expect(tool('files_trash').run({ pid: '0', ids: [] })).rejects.toThrow()
  await expect(tool('files_trash').run({ pid: '0', ids: [123] })).rejects.toThrow()
  await expect(tool('files_trash').run({ 'pid': '0', 'ids': ['123'], 'fid[0]': '321' })).rejects.toThrow()
  expect(request.get).not.toHaveBeenCalled()
  expect(request.post).not.toHaveBeenCalled()

  await tool('files_search').run({ date: '2026-01', cid: '0' })
  expect(request.get.mock.lastCall?.[1]?.params).toMatchObject({ search_value: '', date: '2026-01', cid: '0' })
})

it('passes the upstream download result only to the download boundary', async () => {
  const { drive, download, request, tool } = setup()
  const upstream = { url: {
    url: 'https://example.test/file',
    auth_cookie: { expire: '', name: 'fixture', path: '/', value: 'dummy' },
  } }
  vi.spyOn(drive.video, 'getFileDownloadUrl').mockResolvedValue(upstream)

  await expect(tool('files_download').run({ pickcode: 'example123' })).resolves.toEqual({ url: 'http://127.0.0.1:12345/download/example' })
  expect(download).toHaveBeenCalledExactlyOnceWith(upstream)
  await expect(tool('video_streams').run({ pickcode: 'https://example.test/file' })).rejects.toBeInstanceOf(z.ZodError)
  expect(request.get).not.toHaveBeenCalled()
})

it('forwards the resume identifier and cancellation signal to the upload boundary', async () => {
  const { upload, tool } = setup()
  const { signal } = new AbortController()
  const input = { path: '/test/fixture.txt', cid: largeId, resumeId: 'fixture' }
  await tool('files_upload').run(input, signal)
  expect(upload).toHaveBeenCalledExactlyOnceWith(input, signal)
  await expect(tool('files_upload').run(input, AbortSignal.abort())).rejects.toThrow()
  expect(upload).toHaveBeenCalledTimes(1)
})

it('deletes cloud tasks without calling the legacy signature endpoint', async () => {
  const { request, tool } = setup()
  await tool('offline_delete_tasks').run({ hashes: ['abc123'], flag: 0 })
  expect(request.get).not.toHaveBeenCalled()
  expect(request.post).toHaveBeenCalledExactlyOnceWith('https://clouddownload.115.com/web/', {
    data: { 'hash[0]': 'abc123', 'flag': 0, 'ac': 'task_del' },
    credentials: 'include',
  })
})

describe('signed cloud download operations', () => {
  it('gets the signature on the server and excludes it from the space result', async () => {
    const { request, tool } = setup()
    request.get.mockImplementation(async () => Response.json({ state: true, sign: 'fixture-sign', time: 1234, data: 5, limit: 1, size: '1 GB' }))
    await expect(tool('offline_space').run({})).resolves.toEqual({ state: true, code: 0, data: 5, limit: 1, size: '1 GB' })
    await tool('offline_clear_tasks').run({ flag: 1 })
    expect(request.post.mock.lastCall?.[1]?.data).toEqual({ flag: 1, sign: 'fixture-sign', time: 1234 })
  })

  it('stops before the destructive call if the server did not issue a signature', async () => {
    const { request, tool } = setup()
    await expect(tool('offline_clear_tasks').run({ flag: 0 })).rejects.toThrow('valid signature')
    expect(request.post).not.toHaveBeenCalled()
  })
})

it('keeps security keys out of MCP inputs and defers deletion to the local confirmation page', async () => {
  const { tool, request, context } = setup()
  const authorize = vi.fn(async () => ({ status: 'pending', operationId: 'fixture-operation' }))
  Object.assign(context, { authorize })
  for (const name of ['trash_delete', 'trash_empty']) {
    const input = name === 'trash_delete' ? { ids: ['123'] } : {}
    expect(z.toJSONSchema(tool(name).inputSchema)).not.toHaveProperty('properties.password')
    await expect(tool(name).run({ ...input, password: '123456' })).rejects.toThrow()
    await expect(tool(name).run(input)).resolves.toMatchObject({ status: 'pending' })
  }
  expect(authorize.mock.calls).toEqual([[{ kind: 'trash_delete', ids: ['123'] }], [{ kind: 'trash_empty' }]])
  expect(request.post).not.toHaveBeenCalled()
})

it('accepts an archive password only through the local confirmation page', async () => {
  const { tool, context, request } = setup()
  expect(z.toJSONSchema(tool('archive_extract').inputSchema)).not.toHaveProperty('properties.secret')
  await expect(tool('archive_extract').run({ pick_code: 'fixture', secret: 'fixture-password' })).rejects.toThrow()
  await tool('archive_extract').run({ pick_code: 'fixture', passwordRequired: true })
  expect(context.authorize).toHaveBeenCalledExactlyOnceWith({ kind: 'archive_extract', pick_code: 'fixture' })
  expect(request.post).not.toHaveBeenCalled()
})

it('bounds explicit page sizes and the search window before making a request', async () => {
  const { request, tool } = setup()
  await expect(tool('files_list').run({ limit: 1151 })).rejects.toThrow()
  await expect(tool('shortcuts_list').run({ limit: 1151 })).rejects.toThrow()
  await expect(tool('offline_paths').run({ limit: 1151 })).rejects.toThrow()
  await expect(tool('archive_list').run({ pick_code: 'fixture', page_count: 1000 })).rejects.toThrow()
  await expect(tool('files_search').run({ search_value: 'fixture', offset: 9900 })).rejects.toThrow('Narrow your search')
  await expect(tool('labels_files').run({ file_label: '1', offset: 9900 })).rejects.toThrow('Narrow your search')
  expect(request.get).not.toHaveBeenCalled()

  await tool('files_search').run({ search_value: 'fixture', offset: 9900, limit: 100 })
  expect(request.get).toHaveBeenCalledTimes(1)
})

it('scores files or folders, batches large requests, forwards cancellation, and reads score in files_info', async () => {
  const { request, tool } = setup()
  const scoreTool = tool('files_score')
  expect(scoreTool).toMatchObject({ readOnly: false, destructive: false, idempotent: true })

  const { signal } = new AbortController()
  await scoreTool.run({ ids: [largeId, '123'], score: 4 }, signal)
  expect(request.post.mock.lastCall).toEqual([
    'https://webapi.115.com/files/score',
    { data: { file_id: `${largeId},123`, score: 4 }, signal },
  ])

  await scoreTool.run({ ids: [largeId], score: 0 }, signal)
  expect(request.post.mock.lastCall).toEqual([
    'https://webapi.115.com/files/score',
    { data: { file_id: largeId, score: 0 }, signal },
  ])

  const batchSize = Api.FileApi.Req.SCORE_FILES_BATCH_SIZE
  const batchIds = Array.from({ length: batchSize + 2 }, (_, index) => String(index + 1))
  const batchController = new AbortController()
  request.post.mockImplementationOnce(async () => {
    batchController.abort(new DOMException('cancelled', 'AbortError'))
    return Response.json({ state: true, error: '', errno: '' })
  })
  await expect(scoreTool.run({ ids: batchIds, score: 5 }, batchController.signal)).rejects.toThrow('cancelled')
  expect(request.post).toHaveBeenCalledTimes(3)
  expect(request.post.mock.lastCall).toEqual([
    'https://webapi.115.com/files/score',
    { data: { file_id: batchIds.slice(0, batchSize).join(','), score: 5 }, signal: batchController.signal },
  ])

  request.get.mockResolvedValueOnce(Response.json({
    state: true,
    file_name: 'rated-folder',
    file_category: '0',
    score: '5',
  }))
  await expect(tool('files_info').run({ cid: largeId }, signal)).resolves.toMatchObject({
    state: true,
    data: { file_name: 'rated-folder', file_category: 0, score: 5 },
  })
  expect(request.get.mock.lastCall).toEqual([
    'https://webapi.115.com/category/get',
    { params: { aid: 1, cid: largeId }, signal },
  ])
})

it('rejects invalid files_score inputs before dispatching requests', async () => {
  const { request, tool } = setup()
  const scoreTool = tool('files_score')
  const invalidInputs = [
    { ids: [], score: 3 },
    { ids: [123], score: 3 },
    { ids: ['123'], score: -1 },
    { ids: ['123'], score: 6 },
    { ids: ['123'], score: 2.5 },
    { ids: ['123'], score: '4' },
    { ids: ['123'], score: 4, extra: true },
  ]
  for (const input of invalidInputs) {
    await expect(scoreTool.run(input)).rejects.toThrow()
  }
  expect(request.post).not.toHaveBeenCalled()
})

it.each(['url', 'file_url_302'])('proxies archive %s without returning the raw link', async (field) => {
  const { request, tool, download } = setup()
  const url = 'https://dl.115cdn.net/example?key=fixture'
  request.get.mockResolvedValueOnce(Response.json({ state: true, data: { [field]: url } }))
  const result = await tool('archive_download_file').run({ pick_code: 'fixture', full_name: 'sample.txt' })
  expect(download).toHaveBeenCalledWith({ url: { url } })
  expect(JSON.stringify(result)).not.toContain('key=fixture')
})

it('does not proxy or expose links attached to a failed archive response', async () => {
  const { request, tool, download } = setup()
  for (const data of [undefined, { url: 'https://dl.115cdn.net/file?key=fixture' }]) {
    request.get.mockResolvedValueOnce(Response.json({ state: false, code: 404, data }))
    const result = await tool('archive_download_file').run({ pick_code: 'fixture', full_name: 'sample.txt' })
    expect(result).toEqual({ state: false, code: 404, message: '压缩包内文件下载失败' })
  }
  expect(download).not.toHaveBeenCalled()
})
