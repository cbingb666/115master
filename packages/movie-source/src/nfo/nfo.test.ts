import type { NfoDirectoryFile } from './artwork.ts'
import { describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../model/errors.ts'
import { getPrimaryRating } from '../model/nfo.ts'
import {
  decodeNfoCp437,
  findStrictVideoNfo,
  findVideoNfoWithPort,
  getNfoDetails,
  loadStrictLocalNfo,
  matchNfoArtwork,
  parseNfo,
  parseStrictNfoBytes,
  parseStrictNfoFacts,
  verifyStrictNfoFactsForVideo,
} from './index.ts'

function file(name: string, parentId = '23', isVideo = false, extra: Partial<NfoDirectoryFile> = {}): NfoDirectoryFile {
  return {
    id: `${parentId}/${name}`,
    parentId,
    name,
    isVideo,
    pickCode: `pc-${name}`,
    thumbnailUrl: 'https://images.example/art',
    ...extra,
  }
}

describe('nfo engine', () => {
  it('parses standard NFO movie fields, multi-source ratings, streams, and artwork', () => {
    const raw = `<?xml version="1.0" encoding="UTF-8"?>
<movie>
  <title>灯塔来信</title>
  <originaltitle>Letters from the Lighthouse</originaltitle>
  <plot><![CDATA[在海边重逢 <朋友>。]]></plot>
  <premiered>2025-01-02</premiered>
  <productiondate>2024-02-29</productiondate>
  <runtime>100</runtime>
  <code>STUDIO-001</code>
  <uniqueid type="imdb" default="true">example-123</uniqueid>
  <tmdbid>42</tmdbid>
  <num>DEMO-23</num>
  <ratings>
    <rating name="缺量表"><value>3</value></rating>
    <rating name="NFO" max="5"><value>2</value></rating>
    <rating name="示例站" max="5" default="true"><value>4.2</value><votes>31</votes></rating>
  </ratings>
  <director>陆一</director>
  <credits>林二</credits>
  <actor><name>何三</name><role>船长</role><gender>Female</gender></actor>
  <studio>虚构影业</studio><set><name>海边故事</name></set><genre>剧情</genre>
  <tag><name>灯塔</name><description>海边指引</description></tag><country>中国</country>
  <thumb aspect="poster">./封面.JPG</thumb><fanart><thumb>背景.jpg</thumb></fanart>
  <fileinfo><streamdetails>
    <video><codec>h264</codec><width>1920</width><height>1080</height></video>
    <audio><language>chi</language><channels>2</channels></audio>
    <subtitle><language>eng</language></subtitle>
  </streamdetails></fileinfo>
</movie>`

    const parsed = parseNfo(raw)
    expect(parsed.raw).toBe(raw)
    expect(parsed.movie).toMatchObject({
      kind: 'movie',
      code: 'STUDIO-001',
      title: '灯塔来信',
      originalTitle: 'Letters from the Lighthouse',
      plot: '在海边重逢 <朋友>。',
      premiered: '2025-01-02',
      productionDate: '2024-02-29',
      year: '2025',
      runtime: 100,
      uniqueIds: [
        { type: 'imdb', value: 'example-123', default: true },
        { type: 'tmdb', value: '42' },
        { type: '', value: 'DEMO-23' },
      ],
      actors: [{ name: '何三', role: '船长', sex: 1 }],
      tags: [{ name: '灯塔', description: '海边指引' }],
      artwork: [{ role: 'poster', name: './封面.JPG' }, { role: 'fanart', name: '背景.jpg' }],
    })
    expect(getPrimaryRating(parsed.movie)).toEqual({ name: '示例站', value: 4.2, max: 5, votes: 31, default: true })
    expect(getNfoDetails(parsed.movie!, [])?.rows).toContainEqual(['片商编号', 'STUDIO-001'])
  })

  it.each([
    '  非 XML 的发行说明\r\n第二行',
    '<movie><title>残缺',
    '<extras><title>未知类型</title></extras>',
    '<!DOCTYPE movie SYSTEM "https://example.invalid/external.dtd"><movie><title>示例</title></movie>',
    '<!DOCTYPE movie [<!ENTITY example "替换文本">]><movie><title>&example;</title></movie>',
  ])('guards against unsafe or non-XML content: %s', (raw) => {
    expect(parseNfo(raw)).toEqual({ raw })
  })

  it('decodes CP437 ASCII art and preserves line breaks', () => {
    const bytes = Uint8Array.of(0xDA, 0xC4, 0xC4, 0xC4, 0xC4, 0xBF, 0x0A, 0xC0, 0xC4, 0xC4, 0xC4, 0xC4, 0xD9)
    expect(decodeNfoCp437(bytes)).toBe('┌────┐\n└────┘')
  })

  it('matches local artwork and enforces complete directory check for generic names', () => {
    const item = file('灯塔来信.nfo')
    const nearby = [item, file('灯塔来信.mp4', '23', true), file('poster.jpg'), file('fanart2.jpg'), file('fanart1.jpg')]
    expect(matchNfoArtwork(item, undefined, nearby, false)).toEqual([])
    expect(matchNfoArtwork(item, undefined, nearby, true).map(art => art.file.name)).toEqual(['poster.jpg', 'fanart1.jpg', 'fanart2.jpg'])
    expect(matchNfoArtwork(item, undefined, [...nearby, file('另一部电影.mkv', '23', true)], true)).toEqual([])
  })

  it('enforces strict NFO validation and preserves full NfoMovie fields with SHA dedup', async () => {
    const encoder = new TextEncoder()
    for (const xml of [
      '<!DOCTYPE test><movie/>',
      '<?xml-stylesheet type="text/xsl" href="x.xsl"?><movie/>',
      '<movie><uniqueid type="imdb">1</uniqueid><uniqueid type="imdb">2</uniqueid></movie>',
      '<movie><uniqueid type="jav">DEF-456</uniqueid></movie>',
      '<episodedetails><season>1</season><episode>2</episode></episodedetails>',
    ]) {
      try {
        parseStrictNfoBytes(encoder.encode(xml), 'ABC-123.mp4')
        expect.unreachable()
      }
      catch (error) {
        expect(isScraperError(error, 'ambiguous')).toBe(true)
      }
    }

    const xml = `<movie><title>风</title><premiered>2025-11-01</premiered><genre>剧情</genre><director>林一</director>
      <poster>poster.jpg</poster><actor><name>示例甲</name><thumb>actor.jpg</thumb></actor>
      <fanart><thumb>scene.jpg</thumb></fanart><thumb aspect="fanart">scene-copy.jpg</thumb></movie>`
    const video = file('ABC-123.1080p.mp4', '42', true, { id: '1' })
    const nfo = file('aBc-123.1080p.NFO', '42', false, { id: '3' })
    const files = [
      video,
      nfo,
      file('actor.jpg', '42', false, { id: '5' }),
      file('poster.jpg', '42', false, { id: '6' }),
      file('scene.jpg', '42', false, { id: '7', sha: 'same' }),
      file('scene-copy.jpg', '42', false, { id: '8', sha: 'same' }),
    ]

    const loaded = await loadStrictLocalNfo(video, files, {}, {
      readNfoBytes: async () => encoder.encode(xml),
      createImageHandle: (role, target, actor) => ({
        id: `NFO:${target.id}`,
        role,
        actor,
        source: 'NFO',
        online: false,
      }),
    })

    expect(loaded.result?.movie).toMatchObject({
      title: '风',
      premiered: '2025-11-01',
      year: '2025',
      directors: [{ name: '林一' }],
      genres: [{ name: '剧情' }],
      actors: [{ name: '示例甲' }],
    })
    expect(loaded.poster?.id).toBe('NFO:6')
    expect(loaded.portraits.map(item => [item.actor, item.id])).toEqual([['示例甲', 'NFO:5']])
    expect(loaded.stills.map(item => item.id)).toEqual(['NFO:7'])
  })

  it('locates non-strict video NFO: prefers matching stem, searches incomplete pages, and falls back to movie.nfo only for single-video complete directories', async () => {
    const signal = new AbortController().signal
    const target = { id: '8', parentId: '42', name: '河岸.S01E03.mkv' }

    const searchFiles = vi.fn(async () => [] as NfoDirectoryFile[])
    const ownHit = await findVideoNfoWithPort(target, signal, {
      listDirectory: async () => ({
        items: [
          file(target.name, '42', true, { id: '8' }),
          file('movie.nfo', '42', false, { id: '2' }),
          file('河岸.S01E03.NFO', '42', false, { id: '9' }),
        ],
        complete: true,
      }),
      searchFiles,
    })
    expect(ownHit?.item.id).toBe('9')
    expect(ownHit?.complete).toBe(true)
    expect(searchFiles).not.toHaveBeenCalled()

    const fallbackHit = await findVideoNfoWithPort(target, signal, {
      listDirectory: async () => ({
        items: [
          file(target.name, '42', true, { id: '8' }),
          file('Movie.NFO', '42', false, { id: '2' }),
        ],
        complete: true,
      }),
    })
    expect(fallbackHit?.item.id).toBe('2')

    const multiVideoMiss = await findVideoNfoWithPort(target, signal, {
      listDirectory: async () => ({
        items: [
          file(target.name, '42', true, { id: '8' }),
          file('另一个.mkv', '42', true, { id: '11' }),
          file('movie.nfo', '42', false, { id: '2' }),
          file('河岸.S01E03.nfo', '404', false, { id: '9' }),
          file('河岸.S01E030.nfo', '42', false, { id: '12' }),
        ],
        complete: true,
      }),
    })
    expect(multiVideoMiss).toBeUndefined()

    const pagedSearch = vi.fn(async () => [
      file('河岸.S01E03.nfo', '43', false, { id: '10' }),
      file('河岸.S01E03.nfo', '42', false, { id: '9' }),
    ])
    const pagedHit = await findVideoNfoWithPort(target, signal, {
      listDirectory: async () => ({
        items: [
          file(target.name, '42', true, { id: '8' }),
          file('movie.nfo', '42', false, { id: '2' }),
        ],
        complete: false,
      }),
      searchFiles: pagedSearch,
    })
    expect(pagedSearch).toHaveBeenCalledExactlyOnceWith('42', '河岸.S01E03.nfo', signal)
    expect(pagedHit?.item.id).toBe('9')
    expect(pagedHit?.complete).toBe(false)
  })

  it('blocks generic movie.nfo when an mpg or mpeg candidate video exists in the same directory', () => {
    const primary = file('alpha.mp4', '42', true, { id: '1', sha: 'a'.repeat(40), updatedAt: '100' })
    const secondMpg = file('bonus.mpg', '42', false, { id: '2' })
    const generic = file('movie.nfo', '42', false, { id: '3' })
    const result = findStrictVideoNfo(primary, [primary, secondMpg, generic])
    expect(result.nfo).toBeUndefined()
    expect(result.videos.map(v => v.id)).toEqual(['1', '2'])
  })

  it('extracts reusable strict NFO facts and re-verifies per video without leaking prior pass verdicts', () => {
    const raw = `<?xml version="1.0" encoding="UTF-8"?>
<episodedetails>
  <title>第一集</title>
  <season>1</season>
  <episode>1</episode>
  <thumb aspect="poster">./ep1-poster.jpg</thumb>
</episodedetails>`
    const bytes = new TextEncoder().encode(raw)
    const facts = parseStrictNfoFacts(bytes)
    expect(facts.complete).toBe(true)
    expect(facts.season).toBe(1)
    expect(facts.episode).toBe(1)
    expect(facts.declarations).toContain('ep1-poster.jpg')

    expect(() => verifyStrictNfoFactsForVideo(facts, 'Show.S01E01.mp4')).not.toThrow()
    expect(() => verifyStrictNfoFactsForVideo(facts, 'Show.S01E02.mp4')).toThrow()
  })
})
