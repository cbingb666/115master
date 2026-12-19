import { Core } from '@115master/drive115'
import { expect, it, vi } from 'vitest'
import { currentDestination, destinationIssue, validateDestination } from '../destination'

const info = vi.hoisted(() => vi.fn().mockResolvedValue({ state: true, data: { availability_state: 0 } }))
const files = vi.hoisted(() => vi.fn())
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFilesWithFallback: files, getFileInfo: info } } }))

const root = { cid: '0', name: '全部文件' }
const kyoto = { cid: '42', name: '京都' }

it('点击时复制面包屑，切换目录和改名不会修改已打开的任务', () => {
  const path = [root, { ...kyoto }]
  const target = currentDestination('42', path)
  path[1]!.name = '大阪'
  path.pop()
  expect(target).toEqual({ source: 'current', cid: '42', path: [root, kyoto] })
})

it('根目录是明确目标，无唯一目录或面包屑未就绪时要求选择', () => {
  expect(currentDestination('0', [])).toEqual({ source: 'current', cid: '0', path: [root] })
  for (const cid of ['', 'search', '43', '0']) {
    expect(currentDestination(cid, [root, kyoto])).toMatchObject({ cid: null, error: expect.any(String) })
  }
})

it('只有明确请求根目录且读取成功时才允许空路径', async () => {
  files.mockResolvedValue({ state: true, path: [] })
  expect(await validateDestination(currentDestination('0', []))).toEqual({ source: 'current', cid: '0', path: [root] })
  expect(await validateDestination(currentDestination('42', [root, kyoto]))).toMatchObject({ cid: null, error: expect.any(String) })
})

it('按 ID 回读最新路径，保留来源并统一根目录名称', async () => {
  files.mockResolvedValueOnce({ state: true, path: [{ cid: '0', name: '' }, { ...kyoto, name: '新名称' }] })
  const target = await validateDestination({ source: 'global', cid: '42', path: [] })
  expect(target).toEqual({ source: 'global', cid: '42', path: [root, { ...kyoto, name: '新名称' }] })
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ cid: '42', limit: 1 }), undefined)
})

it.each([
  { state: false, message: '无权限' },
  { state: true, path: [root] },
  { state: true, path: [root, { cid: '42', name: '' }] },
  { state: true, path: [root, kyoto], writable: false },
  { state: true, path: [root, { ...kyoto, can_write: 0 }] },
])('读取失败、路径不完整或明确只读时不能沿用旧目录或回退到根目录 %#', async (response) => {
  files.mockResolvedValueOnce(response)
  const target = await validateDestination(currentDestination('42', [root, kyoto]))
  expect(target).toMatchObject({ source: 'current', cid: null, error: expect.any(String) })
})

it('未配置时不查询最近保存，也不默认选根目录', async () => {
  files.mockClear()
  const target = await validateDestination({ source: 'global', cid: '', path: [] })
  expect(target).toMatchObject({ cid: null, error: expect.stringContaining('未设置') })
  expect(files).not.toHaveBeenCalled()
})

it('提交前网络异常可以重试，明确不可写要求另选目录', async () => {
  files.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await destinationIssue('global', '42', '京都')).toMatchObject({ kind: 'retry' })
  files.mockResolvedValueOnce({ state: false, message: '无权写入' })
  expect(await destinationIssue('global', '42', '京都')).toMatchObject({ kind: 'denied' })
})

it.each([1, 2, 3])('文件列表仍有完整路径时以文件属性的不可用状态 %i 为准', async (availability) => {
  files.mockResolvedValueOnce({ state: true, path: [root, kyoto] })
  info.mockResolvedValueOnce({ state: true, data: { availability_state: availability } })
  expect(await validateDestination(currentDestination('42', [root, kyoto]))).toMatchObject({ cid: null, error: expect.any(String) })
})

it.each([
  ['目录权限检查超时，请稍后重试', 'retry'],
  ['该目录权限检查暂时失败', 'retry'],
  ['没有权限', 'denied'],
  ['无权访问该目录', 'denied'],
  ['目录已被删除', 'invalid'],
])('列表和属性按实际检查结果处理“%s”', async (message, kind) => {
  const failure = { state: false, message, code: 2 }
  files.mockResolvedValueOnce(failure)
  expect(await destinationIssue('global', '42', '全部文件 / 京都')).toMatchObject({ kind })
  files.mockResolvedValueOnce({ state: true, path: [root, kyoto] })
  info.mockResolvedValueOnce(failure)
  expect(await destinationIssue('global', '42', '全部文件 / 京都')).toMatchObject({ kind })
})

it.each([
  new Core.Drive115Error('目录属性响应无法解析', Core.Drive115ErrorCode.DecodeError),
  new Core.Drive115Error('登录已失效', Core.Drive115ErrorCode.SessionExpired),
  new Core.Drive115Error('网络连接中断', Core.Drive115ErrorCode.NetworkError),
])('属性检查异常“$message”时不能跳过检查，恢复后重新校验原目录', async (error) => {
  files.mockResolvedValue({ state: true, path: [root, kyoto] })
  info.mockClear().mockRejectedValueOnce(error)
  expect(await destinationIssue('global', '42', '全部文件 / 京都')).toMatchObject({ kind: 'retry' })
  expect(await destinationIssue('global', '42', '全部文件 / 京都')).toBeUndefined()
  expect(info).toHaveBeenCalledTimes(2)
})
