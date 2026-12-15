import { expect, it } from 'vitest'
import { parseThePornDBMovie } from '../thePornDBMovie'

const hash = '0123456789abcdef'

it('用官方影片字段构建可展示的影片资料', () => {
  const movie = parseThePornDBMovie({
    data: {
      id: 'example-scene',
      slug: 'day-at-the-lighthouse',
      title: ' 灯塔的一天 ',
      description: ' 虚构的海边故事。 ',
      sku: ' COAST-007 ',
      external_id: 'external-007',
      date: '2025-07-25',
      duration: 1350,
      directors: [{ name: '周舟' }],
      site: { name: '北岸工作室', url: 'https://studio.example.test' },
      performers: [{
        name: '林青',
        slug: 'qing-lin',
        thumbnail: 'https://thumb.theporndb.net/example/portrait.jpg',
        extras: { gender: 'Female' },
      }],
      tags: [{ name: '灯塔' }],
      url: 'https://studio.example.test/example-scene',
      links: { 工作室: 'https://studio.example.test/example-scene', 资料库: 'https://info.example.test/example-scene' },
      trailer: 'https://studio.example.test/trailer',
      posters: { full: 'https://cdn.theporndb.net/example/poster.jpg' },
      background: { large: 'https://cdn.theporndb.net/example/still.jpg' },
      background_back: { medium: 'https://cdn.theporndb.net/example/back.jpg' },
      media: { url: 'https://cdn.theporndb.net/example/still.jpg' },
      hashes: [{ hash: hash.toUpperCase(), type: 'OSHASH' }],
    },
  }, 'scenes', hash)

  expect(movie).toEqual({
    kind: 'movie',
    code: 'COAST-007',
    title: '灯塔的一天',
    plot: '虚构的海边故事。',
    premiered: '2025-07-25',
    year: '2025',
    runtime: 23,
    uniqueIds: [{ type: 'theporndb', value: 'example-scene', default: true }],
    directors: [{ name: '周舟' }],
    studios: [{ name: '北岸工作室', url: 'https://studio.example.test/' }],
    actors: [{ name: '林青', url: 'https://theporndb.net/performers/qing-lin', thumb: 'https://thumb.theporndb.net/example/portrait.jpg', sex: 1 }],
    tags: [{ name: '灯塔' }],
    links: [
      { name: '北岸工作室', url: 'https://studio.example.test/example-scene' },
      { name: '资料库', url: 'https://info.example.test/example-scene' },
    ],
    trailer: 'https://studio.example.test/trailer',
    art: {
      poster: { url: 'https://cdn.theporndb.net/example/poster.jpg' },
      landscape: { url: 'https://cdn.theporndb.net/example/still.jpg' },
      fanart: [
        { url: 'https://cdn.theporndb.net/example/still.jpg' },
        { url: 'https://cdn.theporndb.net/example/back.jpg' },
      ],
    },
    provider: {
      name: 'ThePornDB',
      baseUrl: 'https://theporndb.net',
      detailUrl: 'https://theporndb.net/scenes/day-at-the-lighthouse',
    },
  })
})

it('丢弃不安全的链接及图片并使用可用的备用字段', () => {
  const movie = parseThePornDBMovie({
    id: 'example-movie',
    slug: '../danger',
    date: '2025-02-30',
    external_id: ' COAST-008 ',
    url: 'javascript:alert(1)',
    links: {
      工作室: 'https://user:pass@studio.example.test/movie',
      资料库: '//info.example.test/movie',
    },
    site: { name: '北岸工作室', url: 'https:studio.example.test' },
    trailer: 'data:text/plain,example',
    posters: { full: 'https://cdn.theporndb.net.example.test/example/poster.jpg' },
    poster: 'http://thumb.theporndb.net/example/poster.jpg',
    poster_image: 'https://cdn.theporndb.net/example/poster.jpg',
    image: 'https://fake-user@cdn.theporndb.net/example/still.jpg',
    performers: [{ full_name: '许帆', image: 'https://images.example.test/portrait.jpg' }],
    hashes: [{ hash, type: 'OSHASH', duration: 22 }],
  }, 'movies', hash)

  expect(movie).toMatchObject({
    code: 'COAST-008',
    runtime: 1,
    premiered: undefined,
    year: undefined,
    actors: [{ name: '许帆', thumb: undefined }],
    studios: [{ name: '北岸工作室', url: undefined }],
    links: undefined,
    trailer: undefined,
    art: { poster: { url: 'https://cdn.theporndb.net/example/poster.jpg' }, landscape: undefined, fanart: undefined },
    provider: { detailUrl: 'https://theporndb.net/movies/example-movie' },
  })
})
