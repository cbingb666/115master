// @vitest-environment happy-dom
import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import { DOUBAN_IMAGE_REFERER } from '@115master/movie-source'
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
