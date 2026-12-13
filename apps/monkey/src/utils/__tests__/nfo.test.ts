// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { expect, it } from 'vitest'
import { parseNfo } from '../nfo'
import { matchNfoArtwork } from '../nfoArtwork'
import { getNfoDetails } from '../nfoDetails'

function file(n: string, cid = '23', iv = 0) {
  return { fc: 1, fid: `${cid}/${n}`, n, cid, iv, u: 'https://images.example/art' } as Share.Entity.FileItem
}

it('读取电影常用字段、多来源评分、角色与媒体轨道并保留原文', () => {
  const raw = `<?xml version="1.0" encoding="UTF-8"?>
<movie>
  <title>灯塔来信</title>
  <originaltitle>Letters from the Lighthouse</originaltitle>
  <plot><![CDATA[在海边重逢 <朋友>。]]></plot>
  <premiered>2025-01-02</premiered>
  <runtime>100</runtime>
  <uniqueid type="imdb" default="true">example-123</uniqueid>
  <num>DEMO-23</num>
  <ratings><rating name="示例站" max="5" default="true"><value>4.2</value><votes>31</votes></rating></ratings>
  <director>陆一</director>
  <credits>林二</credits>
  <actor><name>何三</name><role>船长</role></actor>
  <studio>虚构影业</studio><set><name>海边故事</name></set><genre>剧情</genre>
  <tag>灯塔</tag><country>中国</country>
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
    title: '灯塔来信',
    originalTitle: 'Letters from the Lighthouse',
    plot: '在海边重逢 <朋友>。',
    premiered: '2025-01-02',
    runtime: 100,
    uniqueIds: [{ type: 'imdb', value: 'example-123', default: true }, { value: 'DEMO-23' }],
    ratings: [{ name: '示例站', value: 4.2, max: 5, votes: 31, default: true }],
    directors: [{ name: '陆一' }],
    writers: [{ name: '林二' }],
    actors: [{ name: '何三', role: '船长' }],
    studios: [{ name: '虚构影业' }],
    sets: [{ name: '海边故事' }],
    genres: [{ name: '剧情' }],
    tags: [{ name: '灯塔' }],
    countries: ['中国'],
    artwork: [{ role: 'poster', name: './封面.JPG' }, { role: 'fanart', name: '背景.jpg' }],
    streams: [
      { type: 'video', codec: 'h264', width: 1920, height: 1080 },
      { type: 'audio', language: 'chi', channels: 2 },
      { type: 'subtitle', language: 'eng' },
    ],
  })
})

it('保留本地标签名称、说明和顺序，忽略标签网址', () => {
  const { movie } = parseNfo(`<movie>
    <tag url="https://example.test/tags/lighthouse">灯塔</tag>
    <tag><name>海鸥</name><url>https://example.test/tags/seagull</url><description> 海边的鸟。 </description></tag>
    <tag><description>缺少名称。</description></tag>
  </movie>`)

  expect(movie?.tags).toEqual([{ name: '灯塔' }, { name: '海鸥', description: '海边的鸟。' }])
  expect(getNfoDetails(movie!, [])?.rows).toContainEqual(['标签', '灯塔、海鸥'])
})

it('读取本地片商编号、制作日期及演员性别，保留已有编号和发行日期', () => {
  const { movie } = parseNfo(`<movie>
    <code> STUDIO-001 </code><uniqueid type="imdb">example-123</uniqueid>
    <year>2025</year><premiered>2025-01-02</premiered><productiondate> 2024-02-29 </productiondate>
    <actor><name>演员甲</name><gender> Female </gender><role>旅人</role></actor>
    <actor><name>演员乙</name><gender>male</gender></actor>
    <actor><name>演员丙</name><gender>non_binary</gender></actor>
    <actor><name>演员丁</name><gender>unknown</gender></actor>
  </movie>`)

  expect(movie).toMatchObject({
    code: 'STUDIO-001',
    uniqueIds: [{ type: 'imdb', value: 'example-123' }],
    premiered: '2025-01-02',
    productionDate: '2024-02-29',
    year: '2025',
    actors: [
      { name: '演员甲', role: '旅人', sex: 1 },
      { name: '演员乙', sex: 0 },
      { name: '演员丙', sex: undefined },
      { name: '演员丁', sex: undefined },
    ],
  })
  const details = getNfoDetails(movie!, [])
  expect(details?.meta).toBe('2025-01-02')
  expect(details?.rows).toEqual(expect.arrayContaining([['片商编号', 'STUDIO-001'], ['制作日期', '2024-02-29']]))
})

it.each(['2023-02-29', '2024-13', '2024-02-30', '2024-4-09', '2024-02-29T00:00:00Z'])('忽略无效制作日期 %s', (date) => {
  const { movie } = parseNfo(`<movie><title>远航</title><code> </code><productiondate>${date}</productiondate></movie>`)
  expect(getNfoDetails(movie!, [])?.rows).toEqual([])
})

it.each([
  ['tvshow', '<year>2024</year>', { year: '2024' }],
  ['episodedetails', '<showtitle>灯塔来信</showtitle><season>0</season><episode>2</episode><aired>2024-03-09</aired>', { showTitle: '灯塔来信', season: 0, episode: 2, premiered: '2024-03-09' }],
])('读取 %s 的专有字段', (kind, fields, expected) => {
  const raw = `<${kind}><title>试播</title>${fields}<rating>0</rating></${kind}>`
  expect(parseNfo(raw).movie).toMatchObject({ kind, title: '试播', ratings: [{ value: 0, max: 10 }], ...expected })
})

it.each([
  '  非 XML 的发行说明\r\n第二行',
  '<movie><title>残缺',
  '<extras><title>未知类型</title></extras>',
  '<!DOCTYPE movie SYSTEM "https://example.invalid/external.dtd"><movie><title>示例</title></movie>',
  '<!DOCTYPE movie [<!ENTITY example "替换文本">]><movie><title>&example;</title></movie>',
])('无法安全解析时完整保留原文', (raw) => {
  expect(parseNfo(raw)).toEqual({ raw })
})

it('匹配显式文件名和当前片名的图片，忽略外链、路径和其他目录', () => {
  const item = file('灯塔来信.NFO')
  const nearby = [
    item,
    file('封面.jpg', '99'),
    file('封面.jpg'),
    file('灯塔来信-poster.svg'),
    file('灯塔来信-THUMB.webp'),
    file('灯塔来信-fanart10.jpg'),
    file('灯塔来信-fanart2.jpg'),
    file('灯塔来信-fanart.jpg'),
    file('外部.jpg'),
    file('子目录.jpg'),
    file('同目录另一部-fanart.jpg'),
    file('poster.jpg'),
  ]
  const declared = [
    { role: 'poster', name: './封面.JPG' },
    { role: 'fanart', name: 'https://example.invalid/外部.jpg' },
    { role: 'fanart', name: '子目录/子目录.jpg' },
  ] as const
  const match = matchNfoArtwork(item, [...declared], nearby)
  expect(match.map(image => [image.role, image.file.n])).toEqual([
    ['poster', '封面.jpg'],
    ['thumb', '灯塔来信-THUMB.webp'],
    ['fanart', '灯塔来信-fanart.jpg'],
    ['fanart', '灯塔来信-fanart2.jpg'],
    ['fanart', '灯塔来信-fanart10.jpg'],
  ])
  expect(match[0]?.file.cid).toBe('23')
})

it('网盘文件名中含有 # 或 % 时仍按完整片名查找配图', () => {
  const item = file('进度100% #1.nfo')
  const poster = file('进度100% #1-poster.jpg')
  expect(matchNfoArtwork(item, [], [item, poster])).toEqual([{ role: 'poster', file: poster }])
})

it('只在能确认没有其他影片的目录使用通用海报和背景图', () => {
  const item = file('灯塔来信.nfo')
  const nearby = [item, file('灯塔来信.mp4', '23', 1), file('poster.jpg'), file('fanart2.jpg'), file('fanart1.jpg')]
  expect(matchNfoArtwork(item, undefined, nearby, false)).toEqual([])
  expect(matchNfoArtwork(item, undefined, nearby, true).map(art => art.file.n)).toEqual(['poster.jpg', 'fanart1.jpg', 'fanart2.jpg'])
  expect(matchNfoArtwork(item, undefined, [...nearby, file('另一部电影.nfo')], true)).toEqual([])
  expect(matchNfoArtwork(item, undefined, [...nearby, file('另一部电影.mkv', '23', 1)], true)).toEqual([])
})
