// @vitest-environment happy-dom
import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import { DEFAULT_JAV_ORIGINS, DOUBAN_IMAGE_REFERER, extractOnlineArtworkHandles } from '@115master/movie-source'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG, resolveConfiguredSources } from '@115master/movie-source/service'
import { expect, it } from 'vitest'
import { stillCandidates } from '../stills'

it('仅加载来源图床上的剧照，排除海报、横幅和重复图片', () => {
  const cdn = 'https://images.example.test'
  const make = (file: string, source = '豆瓣', previewUrl?: string) =>
    ({ url: `${cdn}/${file}.jpg`, source, previewUrl })
  const first = make('first')
  const second = make('second')
  const poster = make('poster')
  const backdrop = make('backdrop')
  const sources: ConfiguredMovieSource[] = [
    { id: 'Douban', origin: 'https://douban.example.test', allowedImageOrigins: [cdn] },
    { id: 'AniList', origin: 'https://anilist.example.test', allowedImageOrigins: [cdn] },
    { id: 'JavDB', origin: 'https://webapi.115.com', allowedImageOrigins: ['https://webapi.115.com'] },
  ]
  const record = {
    sources: ['豆瓣'],
    poster,
    backdrop,
    stills: [
      first,
      make('first-small'),
      make('poster-medium'),
      backdrop,
      make('backdrop-copy', '豆瓣', backdrop.url),
      make('art', 'AniList'),
      { url: 'https://elsewhere.example.test/x.jpg', source: '豆瓣' },
      { url: 'https://webapi.115.com/files/download', source: 'JavDB' },
      { ...second, referer: 'https://elsewhere.example.test/' },
    ],
  }
  expect(stillCandidates(record, sources, 'https://app.example.test', false)).toEqual([first, second].map(({ url }) => ({
    id: url,
    url,
    online: true,
    referer: DOUBAN_IMAGE_REFERER,
  })))
})

it('读取存量 JavBus DMM 剧照和可信预览，拒绝无关域与带凭据或参数的链接', () => {
  const origin = 'https://bus.example.test'
  const sources = resolveConfiguredSources({
    javOrigins: { ...DEFAULT_JAV_ORIGINS, JavBus: origin },
    stashDB: DEFAULT_STASHDB_CONFIG,
    thePornDB: DEFAULT_THEPORNDB_CONFIG,
  })
  const still = (url: string, previewUrl?: string) => ({ url, previewUrl, source: 'JavBus' })
  const cover = 'https://pics.dmm.co.jp/digital/video/demo/cover.jpg'
  const original = 'https://pics.dmm.co.jp/digital/video/demo/still-1.jpg'
  const preview = `${origin}/pics/sample/demo-2.jpg`
  const record = {
    sources: ['JavBus'],
    poster: still(cover),
    stills: [
      still(cover),
      still(original, `${origin}/pics/sample/demo-1.jpg`),
      still('https://unrelated.example.test/still-2.jpg', preview),
      still(preview),
      still('https://pics.dmm.co.jp.unrelated.example.test/still.jpg'),
      still('https://other.dmm.co.jp/digital/video/demo/still.jpg'),
      still('http://pics.dmm.co.jp/digital/video/demo/still-3.jpg'),
      still('https://user:pass@pics.dmm.co.jp/digital/video/demo/still-4.jpg'),
      still('https://pics.dmm.co.jp/digital/video/demo/still-5.jpg?token=fixture'),
      still('https://pics.dmm.co.jp/digital/video/demo/still-6.jpg#fragment'),
    ],
  }
  expect(stillCandidates(record, sources, 'https://app.example.test', false)).toEqual(
    [original, preview].map(url => ({ id: url, url, online: true, referer: `${origin}/` })),
  )
  const javBus = sources.find(source => source.id === 'JavBus')!
  const gallery = extractOnlineArtworkHandles({
    movie: { art: { landscape: { url: cover }, fanart: record.stills.map(item => ({ url: item.url, preview: item.previewUrl })) } },
    provider: { id: 'JavBus', name: 'JavBus', baseUrl: origin },
    sources: ['JavBus'],
  }, {
    source: javBus.id,
    origin: javBus.origin,
    allowedImageOrigins: javBus.allowedImageOrigins,
    createHandle: (role, id, url) => ({ role, id, url, source: 'JavBus', online: true }),
  })
  expect(gallery.stills.map(still => still.url)).toEqual([original, preview])
})

it('其他来源也可使用自己的可信预览，拒绝属于无关来源的预览', () => {
  const sources: ConfiguredMovieSource[] = [
    { id: 'Douban', origin: 'https://m.douban.com', allowedImageOrigins: ['https://img3.doubanio.com'] },
    { id: 'TMDB', origin: 'https://api.themoviedb.org', allowedImageOrigins: ['https://image.tmdb.org'] },
  ]
  const previewUrl = 'https://img3.doubanio.com/demo.jpg'
  const record = {
    sources: ['豆瓣'],
    stills: [
      { source: '豆瓣', url: 'https://unrelated.example.test/demo.jpg', previewUrl },
      { source: '豆瓣', url: 'https://elsewhere.example.test/demo.jpg', previewUrl: 'https://image.tmdb.org/demo.jpg' },
    ],
  }
  expect(stillCandidates(record, sources, 'https://app.example.test', false)).toEqual([
    { id: previewUrl, url: previewUrl, online: true, referer: DOUBAN_IMAGE_REFERER },
  ])
})
