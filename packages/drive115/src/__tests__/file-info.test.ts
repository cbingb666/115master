import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { FileApiClient } from '../clients/file/client.ts'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115ErrorCode } from '../core/error.ts'

/** Mirrors the web category/get fields observed for a file and folder; identities are synthetic. */
const file = {
  file_name: '旅行记录.zip',
  file_category: '1',
  size: '46.14MB',
  count: 0,
  folder_count: 0,
  ptime: '1755196501',
  utime: '1755196501',
  open_time: 1788860662,
  pick_code: 'example',
  sha1: 'A'.repeat(40),
  paths: [{ file_id: 0, file_name: '根目录' }, { file_id: '9007199254740993', file_name: '旅行' }],
}
const folder = {
  file_name: '旅行',
  file_category: '0',
  size: '43.16GB',
  count: '2070',
  folder_count: '5',
  ptime: '1788860583',
  utime: '1791040637',
  open_time: 1789056484,
  pick_code: 'folder',
  sha1: '',
  paths: [{ file_id: 0, file_name: '根目录' }],
}

function setup(raw: unknown) {
  const get = vi.fn().mockResolvedValue(new Response(JSON.stringify(raw)))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const onError = vi.fn()
  const client = new FileApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115(), onError })
  return { client, get, onError }
}

describe('file attributes', () => {
  it('preserves conflict fields from both response levels', async () => {
    const flags = { is_shared: 1, is_hide: 1, is_secret: true, owner_id: '2', share_uid: 3, hidden: 0 }
    const { client } = setup({ state: true, is_private: 1, share_id: 9, data: { ...file, ...flags } })
    expect(await client.getFileInfo({ cid: '1' })).toMatchObject({ is_private: 1, share_id: 9, data: flags })
  })

  it.each([false, true])('preserves explicit privacy despite missing attributes, state %s', async (state) => {
    const { client } = setup({ state, data: { is_private: '1' } })
    expect(await client.getFileInfo({ cid: '1' })).toMatchObject({ hidden: true, data: undefined })
  })

  it('retains only the identity of an incomplete private file for revocation', async () => {
    const { client } = setup({ state: true, data: { file_id: 7, pick_code: 'changed', is_private: 1, score: 'invalid' } })
    const result = await client.getFileInfo({ cid: '7' })
    expect(result).toMatchObject({ hidden: true, data: { file_id: '7', pick_code: 'changed', is_private: 1 } })
    expect(result.data?.score).toBeUndefined()
  })

  it.each([file, folder])('reads top-level web attributes and keeps string IDs', async (data) => {
    const { client, get } = setup({ state: true, ...data })
    const signal = new AbortController().signal
    const result = await client.getFileInfo({ cid: '9007199254740993' }, signal)
    expect(get).toHaveBeenCalledWith('https://webapi.115.com/category/get', {
      params: { aid: 1, cid: '9007199254740993' },
      signal,
    })
    expect(result.state).toBe(true)
    expect(result.data).toMatchObject({ ...data, file_category: Number(data.file_category), paths: data.paths.map(path => ({ ...path, file_id: String(path.file_id) })) })
  })

  it('accepts nested attributes, zero bytes and missing optional fields', async () => {
    const { client } = setup({ state: true, data: { file_name: 'empty', file_category: 1, file_size: '0' } })
    expect((await client.getFileInfo({ cid: '1' })).data).toEqual({ file_name: 'empty', file_category: 1, file_size: '0' })
  })

  it('preserves file identity, the root parent and availability for locating a history item', async () => {
    const data = { file_category: 1, file_id: '9007199254740993', parent_id: 0, availability_state: '1' }
    const { client } = setup({ state: true, data })
    expect((await client.getFileInfo({ cid: '9007199254740993' })).data).toEqual({
      file_category: 1,
      file_id: '9007199254740993',
      parent_id: '0',
      availability_state: 1,
    })
  })

  it('recognises an inaccessible file even when the response omits its attributes', async () => {
    const { client } = setup({ state: true, availability_state: 3 })
    expect((await client.getFileInfo({ cid: '1' })).data).toEqual({ availability_state: 3 })
  })

  it.each([{ file_id: 2 ** 53 }, { parent_id: -1 }, { availability_state: 'unknown' }])('rejects unsafe attributes %o', async (invalid) => {
    const { client } = setup({ state: true, file_category: 1, ...invalid })
    await expect(client.getFileInfo({ cid: '1' })).rejects.toMatchObject({ code: Drive115ErrorCode.DecodeError })
  })

  it('preserves business failures without trying to parse attributes', async () => {
    const { client } = setup({ state: false, error: '文件不存在' })
    expect(await client.getFileInfo({ cid: '1' })).toMatchObject({ state: false, message: '文件不存在' })
  })

  it('keeps authentication errors in the common error pipeline', async () => {
    const { client, onError } = setup({ state: false, errNo: Drive115ErrorCode.SessionExpired })
    await expect(client.getFileInfo({ cid: '1' })).rejects.toThrow('登录已过期')
    expect(onError).toHaveBeenCalledOnce()
  })

  it('rejects a malformed successful response', async () => {
    const { client } = setup({ state: true, data: {} })
    await expect(client.getFileInfo({ cid: '1' })).rejects.toThrow()
  })

  it.each([
    { rawScore: 0, expected: 0 },
    { rawScore: 4, expected: 4 },
    { rawScore: -1, expected: -1 },
    { rawScore: '0', expected: 0 },
    { rawScore: ' 4 ', expected: 4 },
    { rawScore: '-1', expected: -1 },
    { rawScore: '', expected: undefined },
    { rawScore: '   ', expected: undefined },
  ])('parses score $rawScore as $expected', async ({ rawScore, expected }) => {
    const { client } = setup({
      state: true,
      data: { file_name: 'rated.mkv', file_category: 1, score: rawScore },
    })
    const result = await client.getFileInfo({ cid: '1' })
    expect(result.data?.score).toBe(expected)
  })

  it.each(['abc', '1.5', 1.5])('rejects non-integer score %s', async (invalidScore) => {
    const { client } = setup({
      state: true,
      data: { file_name: 'rated.mkv', file_category: 1, score: invalidScore },
    })
    await expect(client.getFileInfo({ cid: '1' })).rejects.toThrow()
  })
})

it.each([
  { data: { file_name: '资料', availability_state: 1, score: 'bad' } },
  { availability_state: '1', data: { file_name: '资料', availability_state: 0 } },
  { availability_state: 1, data: { file_name: '资料', paths: false } },
  { availability_state: 0, data: { availability_state: '1', file_size: {} } },
])('属性冲突或损坏时保留明确的不可用信号 %#', async (attributes) => {
  const { client } = setup({ state: true, ...attributes })
  expect((await client.getFileInfo({ cid: '8' })).data?.availability_state).toBe(1)
})

it.each([
  [{ state: true, data: [] }, true],
  [{ state: true, data: [], error: '权限检查超时' }, false],
  [{ state: true, data: { availability_state: '未知' } }, false],
] as const)('区分成功但没有可选属性与无法确认状态的响应 %#', async (raw, emptyAttributes) => {
  const { client } = setup(raw)
  await expect(client.getFileInfo({ cid: '8' })).rejects.toMatchObject({
    code: Drive115ErrorCode.DecodeError,
    cause: { issues: [{ params: { emptyAttributes } }] },
  })
})
