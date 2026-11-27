import { describe, expect, it } from 'vitest'
import { createMockDrive115 } from '../api'
import { JavBus, JavDB } from '../jav'
import { createMockWorld } from '../world'

const list = { aid: 1, cid: '0', offset: 0, limit: 1000 }
describe('本地网盘世界', () => {
  it.each([
    { type: 1, extensions: ['txt', 'srt', 'ass', 'vtt', 'md', 'json', 'csv', 'conf'] },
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
      expect(result.data.every(item => item.iv === 1 && item.play_long === 3)).toBe(true)
    else
      expect(result.data.every(item => item.iv === 0)).toBe(true)
  })
  it('多格式视频进入目录播放列表并关联 ASS 和 VTT 字幕', async () => {
    const api = createMockDrive115(createMockWorld())
    const playlist = await api.file.getPlaylist('103')
    expect(playlist.data.map(item => item.ico).sort()).toEqual(['mkv', 'mov', 'webm'])
    const subtitles = await api.file.getMoviesSubtitle({ pickcode: 'mock-demo-webm' })
    expect(subtitles.data.list.map(item => item.type).sort()).toEqual(['ass', 'vtt'])
    expect(subtitles.data.list.every(item => new URL(item.url).pathname.startsWith('/mock-assets/demo.'))).toBe(true)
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
    expect((await api.file.getFiles({ ...list, cid: '100' })).count).toBe(4)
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
    await expect(api.upload.getUploadInfo({ userid: '100000001' })).rejects.toThrow('本地演示尚未实现此请求')
  })
  it('本地演示视频与双源影片信息只使用本地素材并支持分页评论', async () => {
    const world = createMockWorld()
    const video = world.byPickcode('mock-movie-video')
    expect(video.name).toBe('DEMO-001 影片信息演示.mp4')

    const javDB = new JavDB()
    const javBus = new JavBus()
    const dbInfo = await javDB.getInfo('DEMO-001')
    const busInfo = await javBus.getInfo('DEMO-001')
    expect(dbInfo.avNumber).toBe('DEMO-001')
    expect(busInfo.avNumber).toBe('DEMO-001')
    expect(dbInfo.title).not.toBe(busInfo.title)
    expect(dbInfo.preview?.every(item => item.raw?.startsWith('/mock-assets/'))).toBe(true)

    const movieId = JavDB.getMovieId(dbInfo.detailUrl)
    expect(movieId).toBe('mock-demo-001')
    const controller = new AbortController()
    const page1 = await javDB.getReviews(movieId!, 1, controller.signal)
    const page2 = await javDB.getReviews(movieId!, 2, controller.signal)
    expect(page1.comments.length).toBeGreaterThan(0)
    expect(page1.hasMore).toBe(true)
    expect(page2.comments.length).toBeGreaterThan(0)
    expect(page2.hasMore).toBe(false)
  })
})
