import { describe, expect, it, vi } from 'vitest'
import { createMemoryKeyValueCache } from '../../cache/memory.ts'
import { identifyMedia } from '../../identify/index.ts'
import { AVBASE_ORIGIN, createDefaultCategorySourceOrders, DEFAULT_JAV_ORIGINS } from '../../registry/index.ts'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from '../../service/config.ts'
import { createScraperEngine } from '../../service/scraperEngine.ts'
import { createAVBaseClient } from './client.ts'

const signal = new AbortController().signal
const work = {
  id: 42,
  prefix: 'studio',
  work_id: 'DEMO-123',
  title: '示例作品',
  actors: [{ name: '演员甲', image_url: 'https://unknown.test/avatar.jpg' }],
  min_date: 'Sat Feb 08 2014 00:00:00 GMT+0900 (Japan Standard Time)',
  products: [
    {
      maker: { name: '示例公司' },
      label: { name: '示例厂牌' },
      image_url: 'https://pics.dmm.co.jp/demo/cover.jpg',
      thumbnail_url: 'https://other.test/poster.jpg',
      iteminfo: { volume: '125分', director: '导演甲' },
      sample_image_urls: [
        { l: 'https://pics.dmm.co.jp/demo/scene.jpg', s: 'https://pics.dmm.co.jp/demo/s.jpg' },
        { l: 'https://pics.dmm.co.jp/demo/scene.jpg?key=private' },
      ],
    },
    { iteminfo: { description: '同一作品的简介', volume: '140' }, series: { name: '系列甲' } },
  ],
}

function page(works: unknown[], q = 'DEMO-123', total = works.length) {
  const data = { props: { pageProps: { works, q, total } } }
  return new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`)
}

function detailPage(item: typeof work) {
  return new Response(`
    <script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { work: item } } })}</script>
    <a href="/tags/1"> 剧情 </a><a href="/tags/1">剧情</a>
    <a href="${AVBASE_ORIGIN}/tags/2">旅行</a><a href="/tags/3"> </a>
    <a href="https://other.test/tags/4">外站</a><a href="/makers/1">厂商</a>`)
}

describe('createAVBaseClient', () => {
  it('uses one anonymous search and attributes fields to the exact work across product listings', async () => {
    const transport = vi.fn(async () => page([{ ...work, work_id: 'DEMO-124' }, { ...work, tags: [{ name: '剧情' }] }]))
    const result = await createAVBaseClient({ transport }).lookup({ code: 'demo123' }, { signal })
    expect(transport).toHaveBeenCalledExactlyOnceWith(`${AVBASE_ORIGIN}/works?q=DEMO-123`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal,
    })
    expect(result).toMatchObject({
      provider: { id: 'AVBase', detailUrl: `${AVBASE_ORIGIN}/works/studio:DEMO-123` },
      sources: ['AVBase'],
      movie: {
        uniqueIds: [{ type: 'jav', value: 'DEMO-123' }, { type: 'avbase', value: '42' }],
        title: work.title,
        genres: [{ name: '剧情' }],
        actors: [{ name: '演员甲', thumb: undefined }],
        premiered: '2014-02-08',
        runtime: 125,
        studios: [{ name: '示例公司' }],
        directors: [{ name: '导演甲' }],
        sets: [{ name: '系列甲' }],
        plot: '同一作品的简介',
        art: {
          landscape: { url: 'https://pics.dmm.co.jp/demo/cover.jpg' },
          poster: undefined,
          fanart: [{ url: 'https://pics.dmm.co.jp/demo/scene.jpg', preview: 'https://pics.dmm.co.jp/demo/s.jpg' }],
        },
      },
    })
  })

  it('uses only the exact search card when it has tag links', async () => {
    const transport = vi.fn(async () => new Response(`${await page([work]).text()}
      <div class="relative"><a data-slot="button" href="/works/DEMO-124"></a><a href="/tags/1">其他</a></div>
      <div class="relative"><a data-slot="button" href="/works/studio:DEMO-123"></a><a href="/tags/2">剧情</a></div>`))
    const result = await createAVBaseClient({ transport }).lookup({ code: 'DEMO-123' }, { signal })
    expect(result?.movie.genres).toEqual([{ name: '剧情' }])
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it('reads genres only from the matched detail and deduplicates tag links', async () => {
    const transport = vi.fn(async (url: string) => url.includes('?')
      ? page([work])
      : detailPage(work))
    const result = await createAVBaseClient({ transport }).lookup({ code: 'DEMO-123' }, { signal })
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport).toHaveBeenLastCalledWith(`${AVBASE_ORIGIN}/works/studio:DEMO-123`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal,
    })
    expect(result?.movie.genres).toEqual([{ name: '剧情' }, { name: '旅行' }])
  })

  it.each([
    () => new Response('', { status: 404 }),
    () => new Response('invalid'),
    () => detailPage({ ...work, id: 43 }),
  ])('keeps the search match without unverified genres ($#)', async (detail) => {
    const transport = async (url: string) => url.includes('?') ? page([work]) : detail()
    const result = await createAVBaseClient({ transport }).lookup({ code: 'DEMO-123' }, { signal })
    expect(result?.movie.title).toBe(work.title)
    expect(result?.movie.genres).toBeUndefined()
  })

  it('propagates rate limits from the detail page', async () => {
    const transport = async (url: string) => url.includes('?') ? page([work]) : new Response('', { status: 429 })
    await expect(createAVBaseClient({ transport }).lookup({ code: 'DEMO-123' }, { signal })).rejects.toMatchObject({ code: 'rate_limited' })
  })

  it('does not send filenames or silently strip a numeric manufacturer prefix', async () => {
    const transport = vi.fn(async () => page([work]))
    const client = createAVBaseClient({ transport })
    for (const code of ['123DEMO123', 'DEMO-123 private.mp4', 'https://example.test']) {
      expect(await client.lookup({ code }, { signal })).toBeUndefined()
    }
    expect(transport).not.toHaveBeenCalled()
  })

  it('keeps the query identity and the unprefixed canonical link for zero padding', async () => {
    const transport = async () => page([{ ...work, prefix: '' }], 'DEMO-0123')
    const result = await createAVBaseClient({ transport }).lookup({ code: 'DEMO-0123' }, { signal })
    expect(result?.provider.detailUrl).toBe(`${AVBASE_ORIGIN}/works/DEMO-123`)
    expect(result?.movie.uniqueIds?.[0]?.value).toBe('DEMO-0123')
  })

  it.each([
    { works: [] },
    { works: [work, { ...work, prefix: 'alternate', id: 43 }] },
    { works: [work, { ...work, work_id: 'DEMO-0123', id: 43 }] },
    { works: [work], total: 2 },
    { works: [{ ...work, work_id: 'DEMO-1234' }] },
    { works: [{ ...work, work_id: 'DEMO-123A' }] },
    { works: [{ ...work, work_id: '123DEMO-123' }] },
    { works: [{ ...work, work_id: 'OTHER-123', products: [{ product_id: 'DEMO-123' }] }] },
  ])('leaves ambiguous, incomplete and unrelated results empty ($#)', async ({ works, total }) => {
    const client = createAVBaseClient({ transport: async () => page(works, 'DEMO-123', total) })
    expect(await client.lookup({ code: 'DEMO-123' }, { signal })).toBeUndefined()
  })

  it.each([
    [() => new Response('', { status: 429 }), 'rate_limited'],
    [() => new Response('', { status: 403 }), 'challenge'],
    [() => new Response('<title>Just a moment...</title>'), 'challenge'],
    [() => new Response('<html></html>'), 'invalid_data'],
    [() => page([work], 'OTHER-123'), 'invalid_data'],
    [() => page([{ ...work, prefix: '../other' }]), 'invalid_data'],
  ] as const)('distinguishes access and schema failures from misses ($#)', async (response, code) => {
    const client = createAVBaseClient({ transport: async () => response() })
    await expect(client.lookup({ code: 'DEMO-123' }, { signal })).rejects.toMatchObject({ code })
  })

  it('keeps a higher-priority match even when fields are missing', async () => {
    const transport = vi.fn(async () => new Response(`
      <div class="container"><h3>DEMO-123 首选标题</h3>
        <div class="movie"><div class="info"><p><span class="header">識別碼:</span><span>DEMO-123</span></p></div></div>
      </div>`))
    const engine = createScraperEngine({
      config: { getSnapshot: () => ({ javOrigins: DEFAULT_JAV_ORIGINS, stashDB: DEFAULT_STASHDB_CONFIG, thePornDB: DEFAULT_THEPORNDB_CONFIG }) },
      transports: { anonymous: transport, bounded: transport, credential: transport },
    })
    const fileName = 'DEMO-123.mkv'
    try {
      const outcome = await engine.scrapeOne({
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy: { version: 1, nfoEnabled: false, enabledSources: ['JavBus', 'AVBase'], categoryOrders: createDefaultCategorySourceOrders() },
        priority: 2,
        signal,
      })
      expect(outcome).toMatchObject({ matchedSource: 'JavBus', result: { sources: ['JavBus'], movie: { title: '首选标题' } } })
      expect(transport).toHaveBeenCalledTimes(1)
    }
    finally {
      engine.dispose()
    }
  })

  it('runs only for enabled code lookups after a miss and reuses the shared cache', async () => {
    const requests: string[] = []
    const transport = vi.fn(async (url: string) => {
      requests.push(url)
      return url.startsWith(AVBASE_ORIGIN) ? page([{ ...work, tags: ['剧情'] }]) : new Response('', { status: 404 })
    })
    const engine = createScraperEngine({
      config: { getSnapshot: () => ({ javOrigins: DEFAULT_JAV_ORIGINS, stashDB: DEFAULT_STASHDB_CONFIG, thePornDB: DEFAULT_THEPORNDB_CONFIG }) },
      transports: { anonymous: transport, bounded: transport, credential: transport },
      cache: { cache: createMemoryKeyValueCache() },
    })
    const scrape = (fileName: string, enabledSources: ('JavBus' | 'AVBase')[]) => engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy: { version: 1, nfoEnabled: false, enabledSources, categoryOrders: createDefaultCategorySourceOrders() },
      priority: 2,
      signal,
    })
    try {
      await scrape('Summer Lake.2022.mkv', ['AVBase'])
      await scrape('DEMO-123.mkv', [])
      expect(requests).toHaveLength(0)
      for (let i = 0; i < 2; i++) {
        expect(await scrape('DEMO-123.mkv', ['JavBus', 'AVBase'])).toMatchObject({
          status: 'matched',
          matchedSource: 'AVBase',
          result: { movie: { title: work.title } },
        })
      }
      expect(requests).toEqual([`${DEFAULT_JAV_ORIGINS.JavBus}/DEMO-123`, `${AVBASE_ORIGIN}/works?q=DEMO-123`])
    }
    finally {
      engine.dispose()
    }
  })
})
