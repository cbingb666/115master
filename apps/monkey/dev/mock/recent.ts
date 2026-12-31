import type { MockWorld } from './world'
import { Core } from '@115master/drive115'

const covers = ['dawn', 'orbit', 'tide', 'planet4', 'planet3', 'planet5', 'planet6']
const films = ['逐光', '星轨', '潮汐来信', '远方的冰原', '山间散步', '穿越云层', '长夜之后']

export function createMockRecent(world: MockWorld) {
  const scenario = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('recent')
  const linkedVideo = scenario === 'filmRefresh' ? 'mock-video' : scenario === 'library' ? 'mock-tide' : undefined
  const stamps = new Map<string, number>()
  const codes: string[] = []
  const removed = new Set<string>()
  let failed = false

  function seed() {
    if (codes.length || world.scenario === 'empty' || scenario === 'empty')
      return
    const now = new Date()
    if (linkedVideo)
      world.history.set(linkedVideo, 1)
    for (let i = 0; i < 65; i++) {
      const folder = String(600 + Math.floor(i / 10))
      if (i % 10 === 0)
        world.addFolder('100', `自然影集 ${Math.floor(i / 10) + 1}`, folder)
      const episode = i < 7 ? '' : ` · 第 ${String(i + 1).padStart(2, '0')} 集`
      const name = i === 12 ? '星轨' : i === 5 ? '穿越云层，去看清晨的第一束阳光 · 山海纪录片特别剪辑' : films[i % films.length] + episode
      const pickcode = `mock-recent-${i}`
      const node = world.addFile({
        id: String(700 + i),
        name: `${name}.mp4`,
        parentId: folder,
        pickcode,
        url: new URL('../../../../video/demo.mp4', import.meta.url).href,
        size: 15745836,
        video: { width: 1920, height: 1080, duration: 34 },
      })
      node.historyOnly = true
      node.labels = [String(i % 2 + 1)]
      node.starred = i % 3 === 0
      node.score = i === 0 ? 5 : i === 1 ? 4 : i % 6 === 0 ? 3 : 0
      codes.push(pickcode)
      const date = new Date(now)
      if (i >= 5) {
        date.setDate(date.getDate() - (i < 35 ? 1 : 2 + Math.floor((i - 35) / 10)))
        date.setHours(22, 45 - i, 0, 0)
      }
      stamps.set(pickcode, Math.floor(date.getTime() / 1000) - (i < 5 ? i : 0))
      world.history.set(pickcode, i === 1 ? 34 : i === 2 ? 0 : i === 16 ? 1 : i === 4 ? 31 : 8 + i % 18)
    }
  }

  function page(offset: number, limit: number) {
    if (scenario === 'denied')
      throw new Core.Drive115Error('无权查看', Core.Drive115ErrorCode.Unknown, { statusCode: 403 })
    if (!failed && (scenario === 'limited' || (scenario === 'page-error' && offset))) {
      failed = true
      throw scenario === 'limited'
        ? new Core.Drive115Error('访问过于频繁', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 2000 })
        : new Core.Drive115Error('翻页失败', Core.Drive115ErrorCode.NetworkError)
    }
    seed()
    const rows = codes.map((code, index) => {
      /** Exercise real file identity in the library without altering the standalone recent fixture. */
      const pickCode = index === 16 ? linkedVideo ?? code : code
      const node = pickCode === code ? world.get(String(700 + index)) : world.byPickcode(pickCode)
      const position = world.history.get(pickCode)
      const blocked = index === 7 ? 1 : index === 8 ? 2 : index === 9 ? 3 : 0
      return {
        id: String(99000 - index),
        type: 3,
        ...(index === 0 || index === 50 || scenario === 'verify'
          ? { user_id: 100000001, is_private: 0, source: 3, file_category: 1, parent_id: node.parentId, is_mark: Number(node.starred) }
          : { aid: 1, share_id: '0' }),
        file_id: node.id,
        pick_code: pickCode,
        file_name: node.name,
        file_size: node.kind === 'file' ? node.size : undefined,
        update_time: index === 64 ? undefined : stamps.get(code),
        current_time: index === 2 && !position ? undefined : position,
        played_end: position ? Number(position >= 34) : undefined,
        play_long: index === 3 ? undefined : 34,
        thumb: index === 6 ? undefined : new URL(`../../../../video/public/film/covers/${covers[index % covers.length]}.jpg`, import.meta.url).pathname,
        availability_state: world.isDeleted(node) ? 1 : blocked,
        star: Number(node.starred),
        score: node.score,
        labels: node.labels,
      }
    }).filter(row => !removed.has(row.id)).sort((a, b) => (b.update_time ?? 0) - (a.update_time ?? 0))
    return { list: rows.slice(offset, offset + limit), total: rows.length }
  }

  function remove(eventIds: readonly string[]) {
    if (scenario === 'delete-error')
      throw new Core.Drive115Error('删除失败', Core.Drive115ErrorCode.NetworkError)
    for (const id of eventIds)
      removed.add(id)
  }

  /** 视频深链可在空白标签页打开演示历史中的文件。 */
  if (typeof location !== 'undefined' && /^#\/video\/mock-recent-\d+(?:\?|$)/.test(location.hash))
    seed()

  return { page, stamps, scenario, remove }
}
