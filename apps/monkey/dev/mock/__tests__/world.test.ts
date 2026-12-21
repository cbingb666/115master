import { describe, expect, it } from 'vitest'
import { createMockDrive115 } from '../api'
import { createHostJavBusClient, createHostJavDBClient } from '../jav'
import { createMockWorld } from '../world'

const list = { aid: 1, cid: '0', offset: 0, limit: 1000 }
describe('本地网盘世界', () => {
  it.each([
    { type: 1, extensions: ['txt', 'srt', 'ass', 'vtt', 'nfo', 'md', 'json', 'csv', 'conf'] },
    { type: 2, extensions: ['svg', 'jpg', 'png', 'webp', 'gif'] },
    { type: 3, extensions: ['mp3', 'wav', 'flac', 'm4a', 'ogg'] },
    { type: 4, extensions: ['mp4', 'mkv', 'mov', 'webm'] },
    { type: 5, extensions: ['zip', 'tar', 'gz'] },
    { type: 99, extensions: ['bin'] },
  ])('类型 $type 的筛选包含对应格式且不混入其他类型', async ({ type, extensions }) => {
    const api = createMockDrive115(createMockWorld())
    const result = await api.file.getFiles({ ...list, type })
    expect([...new Set(result.data.map(item => item.ico))].sort()).toEqual(extensions.sort())
    expect(result.folder_count).toBe(0)
    expect(result.data.every(item => item.fc === 1)).toBe(true)
    if (type === 4)
      expect(result.data.every(item => item.iv === 1 && item.play_long === (item.pc === 'mock-liquid-spectrum' ? 8 : 3))).toBe(true)
    else
      expect(result.data.every(item => item.iv === 0)).toBe(true)
  })
  it('多格式视频进入目录播放列表并关联 ASS 和 VTT 字幕', async () => {
    const api = createMockDrive115(createMockWorld())
    const playlist = await api.file.getPlaylist('103')
    expect(playlist.data.map(item => item.ico).sort()).toEqual(['mkv', 'mov', 'mp4', 'webm'])
    const subtitles = await api.file.getMoviesSubtitle({ pickcode: 'mock-demo-webm' })
    expect(subtitles.data.list.map(item => item.type).sort()).toEqual(['ass', 'vtt'])
    expect(subtitles.data.list.every(item => new URL(item.url).pathname.startsWith('/mock-assets/demo.'))).toBe(true)
  })
  it('液态频谱通过目录播放列表和视频接口提供 4K 演示素材', async () => {
    const api = createMockDrive115(createMockWorld())
    const pickcode = 'mock-liquid-spectrum'
    const playlist = await api.file.getPlaylist('100')
    expect(playlist.data.find(item => item.pc === pickcode)).toMatchObject({
      fid: '205',
      n: '液态频谱.mp4',
      s: 9304527,
      play_long: 8,
    })
    const video = await api.video.getFilesVideo({ pickcode, share_id: '0', local: '1' })
    expect(video).toMatchObject({
      file_id: '205',
      parent_id: '100',
      file_name: '液态频谱.mp4',
      file_size: '9304527',
      width: 3840,
      height: 2160,
      play_long: 8,
    })
    expect(new URL(video.video_url).pathname).toBe('/mock-assets/liquid-spectrum-4k-hevc.mp4')
    const sources = await api.video.getM3u8(pickcode)
    expect(sources).toEqual([{ name: '360P', quality: 360, url: new URL('liquid-spectrum-360p.m3u8', video.video_url).href }])
    expect(await api.video.getM3u8('mock-video')).toEqual([])
  })
  it('批量删除播放事件不影响文件、回收站和播放位置，翻页与重读保持一致', async () => {
    const world = createMockWorld()
    const api = createMockDrive115(world)
    const first = await api.file.getVideoHistory({ offset: 0, limit: 3 })
    const progress = new Map(world.history)
    await api.file.deleteVideoHistory(['99000', '98999'])
    const remaining = await api.file.getVideoHistory({ offset: 0, limit: 1 })
    expect(remaining.data).toEqual({ list: first.data!.list!.slice(2), total: 63 })
    expect(world.history).toEqual(progress)
    expect(world.get('700').deleted).toBeNull()
    expect(world.get('701').deleted).toBeNull()
    await api.file.deleteFiles({ 'fid[0]': '702', 'pid': '0' })
    const trashed = await api.file.getVideoHistory({ offset: 0, limit: 1 })
    expect(trashed.data?.list?.[0]).toMatchObject({ id: '98998', availability_state: 1 })
    await api.file.deleteVideoHistory(['98998'])
    expect((await api.file.getVideoHistory({ offset: 0, limit: 1 })).data?.total).toBe(62)
    expect(world.get('702').deleted).not.toBeNull()
  })
  it('改名、移动、删除和恢复在目录与回收站之间保持一致', async () => {
    const api = createMockDrive115(createMockWorld())
    await api.file.batchRenameFiles({ 'files_new_name[203]': '已改名.txt' })
    await api.file.moveFiles({ 'fid[0]': '203', 'pid': '100' })
    expect((await api.file.getFiles(list)).data.some(item => item.n === '已改名.txt')).toBe(false)
    expect((await api.file.getFiles({ ...list, cid: '100' })).data.some(item => item.n === '已改名.txt')).toBe(true)
    await api.file.deleteFiles({ 'fid[0]': '203', 'pid': '100' })
    expect((await api.file.getFiles({ ...list, cid: '100' })).data.some(item => item.n === '已改名.txt')).toBe(false)
    expect((await api.file.getRbList({ aid: 7 })).data?.some(item => item.id === '203')).toBe(true)
    await api.file.restoreRbFiles({ 'rid[0]': '203' })
    expect((await api.file.getFiles({ ...list, cid: '100' })).data.some(item => item.n === '已改名.txt')).toBe(true)
    expect((await api.file.getRbList({ aid: 7 })).data?.some(item => item.id === '203')).toBe(false)
  })
  it('排序后分页并在整个目录树中搜索及筛选标签', async () => {
    const api = createMockDrive115(createMockWorld())
    const page = await api.file.getFiles({ ...list, cid: '102', limit: 2, offset: 2, o: 'file_size', asc: 0 })
    expect(page.count).toBe(125)
    expect(page.data.map(item => item.n)).toEqual(['示例文档 123.txt', '示例文档 122.txt'])
    expect(page.path.map(item => item.name)).toEqual(['全部文件', '分页示例'])
    const serialized: Parameters<typeof api.file.getFiles>[0] = { ...list, cid: '102', limit: 2, o: 'file_size', asc: 0 }
    Reflect.set(serialized, 'asc', '0')
    expect((await api.file.getFiles(serialized)).data.map(item => item.n)).toEqual(['示例文档 125.txt', '示例文档 124.txt'])
    const found = await api.file.searchFiles({ ...list, search_value: '本地演示', file_label: '1' })
    expect(found.data.map(item => item.n)).toEqual(['本地演示.mp4'])
    await api.tag.setFileLabels('201', ['1'])
    expect((await api.file.searchFiles({ ...list, search_value: '本地演示', file_label: '1' })).count).toBe(2)
  })
  it('删除父目录隐藏子树，恢复保留原有结构', async () => {
    const api = createMockDrive115(createMockWorld())
    await api.file.deleteFiles({ 'fid[0]': '100', 'pid': '0' })
    expect((await api.file.searchFiles({ ...list, cid: '100', search_value: '本地演示' })).data).toEqual([])
    await api.file.restoreRbFiles({ 'rid[0]': '100' })
    expect((await api.file.getFiles({ ...list, cid: '100' })).count).toBe(5)
    await expect(api.file.moveFiles({ 'fid[0]': '100', 'pid': '103' })).rejects.toThrow('不能将目录移入自身或子目录')
  })
  it('错误和过期场景投影为应用已有 action', async () => {
    const actions: string[] = []
    const error = createMockDrive115(createMockWorld('error'), (result) => {
      actions.push(result.action)
    })
    await expect(error.file.getFiles(list)).rejects.toMatchObject({ action: 'retry' })
    const expired = createMockDrive115(createMockWorld('expired'), (result) => {
      actions.push(result.action)
    })
    await expect(expired.user.getUserAq()).rejects.toMatchObject({ action: 'relogin' })
    expect(actions).toEqual(['retry', 'relogin'])
    await expired.auth.login({ account: 'demo', password: 'demo' })
    expect((await expired.user.getUserAq()).data.uname).toBe('本地演示账户')
  })
  it('取消慢请求不会产生业务错误或继续修改世界', async () => {
    const actions: string[] = []
    const api = createMockDrive115(createMockWorld('slow'), (result) => {
      actions.push(result.action)
    })
    const controller = new AbortController()
    const loading = api.file.getFiles(list, controller.signal)
    controller.abort()
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    expect(actions).toEqual([])
  })
  it('空场景无文件，未覆盖请求明确拒绝', async () => {
    const api = createMockDrive115(createMockWorld('empty'))
    expect((await api.file.getFiles(list)).data).toEqual([])
    await expect(api.upload.credentials()).rejects.toThrow('本地演示尚未实现此请求')
  })
  it.each([
    { label: '默认主站' },
    { label: '自定义主站', javDBOrigin: 'http://db.example.test:8080', javBusOrigin: 'https://bus.example.test' },
  ])('本地演示使用$label链接和本地素材，并支持分页评论', async ({ javDBOrigin, javBusOrigin }) => {
    const world = createMockWorld()
    const video = world.byPickcode('mock-movie-video')
    expect(video.name).toBe('DEMO-001 影片信息演示.mp4')

    const javDB = createHostJavDBClient(javDBOrigin)
    const javBus = createHostJavBusClient(javBusOrigin)
    const dbInfo = await javDB.getInfo('DEMO-001')
    const busInfo = await javBus.getInfo('DEMO-001')
    const uniqueIds = [{ type: 'jav', value: 'DEMO-001', default: true }]
    expect(dbInfo.movie.uniqueIds).toEqual(uniqueIds)
    expect(busInfo.movie.uniqueIds).toEqual(uniqueIds)
    expect(dbInfo.movie.title).not.toBe(busInfo.movie.title)
    expect(dbInfo.provider.detailUrl).toBe(`${javDBOrigin ?? 'https://javdb.com'}/v/mock-demo-001`)
    expect(busInfo.provider.detailUrl).toBe(`${javBusOrigin ?? 'https://www.javbus.com'}/DEMO-001`)
    expect(dbInfo.movie.art?.fanart?.every(item => item.url.startsWith('/mock-assets/'))).toBe(true)

    const movieId = javDB.getMovieId(dbInfo.provider.detailUrl!)
    expect(movieId).toBe('mock-demo-001')
    const controller = new AbortController()
    const page1 = await javDB.getReviews(movieId!, 1, controller.signal)
    const page2 = await javDB.getReviews(movieId!, 2, controller.signal)
    expect(page1.comments.length).toBeGreaterThan(0)
    expect(page1.hasMore).toBe(true)
    expect(page2.comments.length).toBeGreaterThan(0)
    expect(page2.hasMore).toBe(false)
  })

  it('模拟视频转码状态、同目录候选查询与单条/批量加速提交', async () => {
    const world = createMockWorld()
    const api = createMockDrive115(world)

    const folder = await api.file.getFiles({ ...list, cid: '100' })
    expect(folder.data.find(item => item.pc === 'mock-liquid-spectrum')?.vdi).toBe(5)
    expect(folder.data.find(item => item.pc === 'mock-video')?.vdi).toBe(0)

    const beforeInfo = await api.video.getFilesVideo({ pickcode: 'mock-video', share_id: '0', local: '1' })
    expect(beforeInfo.file_status).toBe(0)
    expect(beforeInfo.video_push_state).toBe(false)
    expect(beforeInfo.definition_list).toBeUndefined()
    expect(beforeInfo.video_url).toBe('')

    const candidates = await api.video.getTranscodeCandidates({ pick_code: 'mock-video' })
    expect(candidates.state).toBe(true)
    expect(candidates.data).toEqual(['200', '204'])
    expect(candidates.count).toBe(2)

    await expect(api.video.accelerateTranscode({ op: 'vip_push', pickcode: 'mock-video', sha1: beforeInfo.sha1 }))
      .resolves
      .toMatchObject({ state: true })
    expect((await api.video.getFilesVideo({ pickcode: 'mock-video', share_id: '0', local: '1' })).video_push_state).toBe(true)

    const afterSingle = await api.video.getTranscodeCandidates({ pick_code: 'mock-video' })
    expect(afterSingle.data).toEqual(['204'])
    expect(afterSingle.count).toBe(1)

    await expect(api.video.batchAccelerateTranscode({ file_ids: ['204'] }))
      .resolves
      .toMatchObject({ state: true })
    expect(world.transcodePushed.has('204')).toBe(true)

    await expect(api.video.batchAccelerateTranscode({ file_ids: [] })).rejects.toThrow('批量转码加速需要 1 至 50 个十进制文件 ID 字符串')
    await expect(api.video.batchAccelerateTranscode({
      file_ids: Array.from({ length: 51 }, (_, index) => String(index + 1)),
    })).rejects.toThrow('批量转码加速需要 1 至 50 个十进制文件 ID 字符串')
  })
})
