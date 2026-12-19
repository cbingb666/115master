import type { Api } from '@115master/drive115'
import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDownloadLink } from '../../../src/utils/downloadLink'
import { createMockDrive115 } from '../api'
import { createMockUploadTransport } from '../upload'
import { createMockWorld } from '../world'

const rootList = { aid: 1, cid: '0', offset: 0, limit: 1000 } satisfies Api.FileApi.Req.GetFiles

function readCreatedFolderId(response: Awaited<ReturnType<ReturnType<typeof createMockDrive115>['file']['addFolder']>>): string {
  if ('cid' in response && typeof response.cid === 'string' && response.cid)
    return response.cid
  throw new Error('创建目录响应缺少 cid')
}

function requireFileInfoData(response: Api.FileApi.Res.FileInfo): Api.FileApi.Res.FileInfoData {
  if (!response.data)
    throw new Error('文件属性响应缺少 data')
  return response.data
}

afterEach(() => vi.useRealTimers())

describe('本地网盘公开接口回归', () => {
  it('目录选择请求只返回根目录下的文件夹', async () => {
    const world = createMockWorld()
    const api = createMockDrive115(world)
    const result = await api.file.getFilesWithFallback({
      ...rootList,
      show_dir: 1,
      limit: 30,
      format: 'json',
      natsort: 1,
      nf: '1',
    })

    expect(result.data.map(item => item.n).sort()).toEqual(['分页示例', '图片', '视频与字幕', '音频', '文档与其他', '压缩包'].sort())
    expect(result.data.every(item => item.fc === 0)).toBe(true)
    expect(result.folder_count).toBe(6)
    expect(result.file_count).toBe(0)

    const rootFolders = world.list({ ...rootList, fc: 1 })
    expect(rootFolders.data.map(item => item.n)).toEqual(result.data.map(item => item.n))

    const rootFilesByShowDir = await api.file.getFiles({ ...rootList, show_dir: 0 })
    expect(rootFilesByShowDir.data.map(item => item.n)).toEqual(['欢迎使用本地演示.txt'])
    expect(rootFilesByShowDir.folder_count).toBe(0)

    const rootFilesByFc = world.list({ ...rootList, fc: 2 })
    expect(rootFilesByFc.data.map(item => item.n)).toEqual(['欢迎使用本地演示.txt'])
    expect(rootFilesByFc.folder_count).toBe(0)

    const searchedFolders = await api.file.searchFiles({ ...rootList, search_value: '', fc: 1 })
    expect(searchedFolders.data.every(item => item.fc === 0)).toBe(true)
    expect(searchedFolders.data.map(item => item.n)).toEqual(expect.arrayContaining(result.data.map(item => item.n)))

    const searchedFiles = await api.file.searchFiles({ ...rootList, search_value: '', fc: 2 })
    expect(searchedFiles.data.every(item => item.fc === 1)).toBe(true)
    expect(searchedFiles.data.map(item => item.n)).toContain('欢迎使用本地演示.txt')
  })

  it('真实上传的有效 GIF 在列表与图片接口中提供同一个可预览地址', async () => {
    vi.useFakeTimers()
    const world = createMockWorld()
    const api = createMockDrive115(world)
    const transport = createMockUploadTransport(world)
    const bytes = new Uint8Array(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    const upload = await transport.open({
      kind: 'new',
      options: {
        filename: 'local-pixel.gif',
        userid: '100000001',
        target: 'U_1_101',
        source: { size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) },
      },
    })
    const pending = upload.start()
    await vi.runAllTimersAsync()
    const completed = await pending
    const files = await api.file.getFiles({ ...rootList, cid: '101' })
    const item = files.data.find(item => item.pc === completed.pickcode)
    if (!item)
      throw new Error('上传完成的图片没有出现在目录中')
    const image = await api.image.getFilesImage({ pickcode: item.pc })

    expect(item.n).toBe('local-pixel.gif')
    expect(item.u).toBeTruthy()
    expect(item.u).toBe(image.data.url)
    expect(['blob:', 'http:', 'https:']).toContain(new URL(item.u).protocol)
    const images = await api.file.getFiles({ ...rootList, cid: '101', type: 2, cur: 1 })
    expect(images.data.map(item => item.n).sort()).toEqual(['local-pixel.gif', '演示图片.svg', '横向图片.jpg', '透明竖图.png', '风景比例.webp', '循环动画.gif'].sort())
  })

  it('通过真实链接校验的含逗号 URL 原样生成一个离线任务和一个文件', async () => {
    const api = createMockDrive115(createMockWorld('empty'))
    const url = 'https://example.test/videos/episode-1,2.mp4'
    expect(isDownloadLink(url)).toBe(true)

    const added = await api.offline.postOfflineAddUrls({ 'url[0]': url, 'wp_path_id': '0' })
    const tasks = await api.offline.getOfflineTaskLists()
    const files = await api.file.getFiles(rootList)

    expect(added.result.map(task => task.url)).toEqual([url])
    expect(tasks.tasks.map(task => task.url)).toEqual([url])
    expect(tasks.count).toBe(1)
    expect(files.count).toBe(1)
    expect(files.data).toHaveLength(1)
    expect(files.data[0]).toMatchObject({ fc: 1, n: tasks.tasks[0]?.name })
  })

  it('不同时刻构造的演示数据保持相同种子时间', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2031-01-01T00:00:00Z'))
    const first = await createMockDrive115(createMockWorld()).file.getFiles(rootList)
    vi.setSystemTime(new Date('2032-01-01T00:00:00Z'))
    const second = await createMockDrive115(createMockWorld()).file.getFiles(rootList)

    expect(first.data.map(item => ({ name: item.n, created: item.t, modified: item.tu })))
      .toEqual(second.data.map(item => ({ name: item.n, created: item.t, modified: item.tu })))
    expect(first.data.every(item => item.t === 1794873600 && item.tu === 1794873600)).toBe(true)
  })

  it('后续新建目录使用当前时间并出现在最近创建的首位', async () => {
    vi.useFakeTimers()
    const api = createMockDrive115(createMockWorld())
    const now = new Date('2031-02-03T04:05:06Z')
    vi.setSystemTime(now)
    const addedCid = readCreatedFolderId(await api.file.addFolder({ pid: '0', cname: '刚创建的目录' }))
    const info = requireFileInfoData(await api.file.getFileInfo({ cid: addedCid }))
    const files = await api.file.getFiles({ ...rootList, o: 'user_ptime', asc: 0 })

    expect(info.ptime).toBe(now.getTime() / 1000)
    expect(info.utime).toBe(now.getTime() / 1000)
    expect(files.data[0]).toMatchObject({ fc: 0, cid: addedCid, n: '刚创建的目录', t: now.getTime() / 1000 })
  })

  it('改名保留创建时间并更新时间，两种时间排序分别反映创建和修改顺序', async () => {
    vi.useFakeTimers()
    const api = createMockDrive115(createMockWorld('empty'))
    const firstCreated = new Date('2031-03-01T00:00:00Z')
    const secondCreated = new Date('2031-03-02T00:00:00Z')
    const renamedAt = new Date('2031-03-03T00:00:00Z')
    vi.setSystemTime(firstCreated)
    const firstCid = readCreatedFolderId(await api.file.addFolder({ pid: '0', cname: '较早创建' }))
    vi.setSystemTime(secondCreated)
    const secondCid = readCreatedFolderId(await api.file.addFolder({ pid: '0', cname: '较晚创建' }))
    vi.setSystemTime(renamedAt)
    expect(firstCid).toMatch(/^\d+$/)
    await api.file.batchRenameFiles({ [`files_new_name[${Number(firstCid)}]`]: '较早创建后改名' })
    const info = requireFileInfoData(await api.file.getFileInfo({ cid: firstCid }))
    const byCreated = await api.file.getFiles({ ...rootList, o: 'user_ptime', asc: 0 })
    const byModified = await api.file.getFiles({ ...rootList, o: 'user_utime', asc: 0 })

    expect(info.ptime).toBe(firstCreated.getTime() / 1000)
    expect(info.utime).toBe(renamedAt.getTime() / 1000)
    expect(byCreated.data.map(item => item.cid)).toEqual([secondCid, firstCid])
    expect(byModified.data.map(item => item.cid)).toEqual([firstCid, secondCid])
    expect(byModified.data[0]).toMatchObject({ t: firstCreated.getTime() / 1000, tu: renamedAt.getTime() / 1000 })
  })

  it('字幕文件改名后字幕列表和自动加载项使用新名称', async () => {
    const api = createMockDrive115(createMockWorld())
    await api.file.batchRenameFiles({ 'files_new_name[201]': '已改名的本地字幕.srt' })
    const files = await api.file.getFiles({ ...rootList, cid: '100' })
    const subtitles = await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })

    expect(files.data.find(item => item.fc === 1 && item.fid === '201')?.n).toBe('已改名的本地字幕.srt')
    expect(subtitles.data.list.find(item => item.file_id === '201')?.file_name).toBe('已改名的本地字幕.srt')
    expect(subtitles.data.autoload?.file_name).toBe('已改名的本地字幕.srt')
  })

  it('字幕文件删除后不会继续出现在字幕列表或自动加载项中', async () => {
    const api = createMockDrive115(createMockWorld())
    const before = await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })
    expect(before.data.list.some(item => item.file_id === '201')).toBe(true)

    await api.file.deleteFiles({ 'fid[0]': '201', 'pid': '100' })
    const files = await api.file.getFiles({ ...rootList, cid: '100' })
    const subtitles = await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })

    expect(files.data.some(item => item.fc === 1 && item.fid === '201')).toBe(false)
    expect(subtitles.data.list.some(item => item.file_id === '201')).toBe(false)
    expect(subtitles.data.autoload?.file_id).not.toBe('201')
    expect(subtitles.data.autoload).toBeNull()

    await api.file.restoreRbFiles({ 'rid[0]': '201' })
    const restored = await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })
    expect(restored.data.list).toEqual(before.data.list)
    expect(restored.data.autoload).toEqual(before.data.autoload)
  })

  it('字幕来源跟随当前视频目录并投影新字幕节点的身份和资源', async () => {
    const world = createMockWorld()
    const api = createMockDrive115(world)
    const added = world.addFile({ parentId: '101', name: '另一目录字幕.vtt', pickcode: 'another-subtitle', url: '/mock-assets/demo.srt', size: 250, sha1: 'a'.repeat(40) })
    expect((await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })).data.list.map(item => item.file_id)).toEqual(['201'])

    await api.file.moveFiles({ 'fid[0]': '200', 'pid': '101' })
    const subtitles = await api.file.getMoviesSubtitle({ pickcode: 'mock-video' })
    expect(subtitles.data.list).toEqual([expect.objectContaining({
      file_id: added.id,
      file_name: added.name,
      title: added.name,
      type: 'vtt',
      url: added.url,
      sid: added.pickcode,
      pick_code: added.pickcode,
      sha1: added.sha1,
    })])
    expect(subtitles.data.autoload).toEqual(subtitles.data.list[0])
  })

  it('移动文件更新修改时间且保留创建时间', async () => {
    vi.useFakeTimers()
    const api = createMockDrive115(createMockWorld())
    const movedAt = new Date('2031-04-01T00:00:00Z')
    vi.setSystemTime(movedAt)
    await api.file.moveFiles({ 'fid[0]': '203', 'pid': '100' })
    const info = requireFileInfoData(await api.file.getFileInfo({ cid: '203' }))
    expect(info.ptime).toBe(1794873600)
    expect(info.utime).toBe(movedAt.getTime() / 1000)
    vi.setSystemTime(new Date('2031-04-02T00:00:00Z'))
    await api.file.moveFiles({ 'fid[0]': '203', 'pid': '100' })
    expect(requireFileInfoData(await api.file.getFileInfo({ cid: '203' })).utime).toBe(movedAt.getTime() / 1000)
  })
})

it('重试保留原任务与保存目录并更新到进行中，不新增文件或任务', async () => {
  const world = createMockWorld()
  const api = createMockDrive115(world)
  const tasks = await api.offline.getOfflineTaskLists({ stat: 9 })
  const failed = tasks.tasks[0]
  if (!failed)
    throw new Error('缺少失败演示任务')
  const count = world.offline.size
  const files = world.nodes.size
  const result = await api.offline.postOfflineTaskRestart({ info_hash: failed.info_hash })
  expect(result.state).toBe(true)
  expect(world.offline.size).toBe(count)
  expect(world.nodes.size).toBe(files)
  expect((await api.offline.getOfflineTaskLists({ stat: 9 })).tasks).toEqual([])
  expect((await api.offline.getOfflineTaskLists({ stat: 12 })).tasks).toContainEqual(expect.objectContaining({ info_hash: failed.info_hash, file_id: failed.file_id, status: 1, percentDone: 0 }))
  expect(await api.offline.postOfflineTaskRestart({ info_hash: 'missing-task' })).toMatchObject({ state: false })
})
