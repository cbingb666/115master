import { afterEach, expect, it, vi } from 'vitest'
import { GMRequestInstance } from '../request/gmRequest'
import { createStashDBClient } from '../stashDB'

vi.mock('../request/gmRequest', () => ({ GMRequestInstance: { request: vi.fn() } }))

const request = vi.mocked(GMRequestInstance.request)
const config = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-stashdb-key' }
const client = createStashDBClient(config)

afterEach(() => {
  request.mockReset()
  vi.useRealTimers()
})

it('仅用 API Key 查询当前用户，拒绝重定向并禁用缓存', async () => {
  request.mockResolvedValueOnce(Response.json({ data: { me: { id: 'example-user' } } }))

  await expect(client.testConnection(new AbortController().signal)).resolves.toBe('connected')
  expect(request).toHaveBeenCalledWith(config.endpoint, expect.objectContaining({
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
    headers: { 'Content-Type': 'application/json', 'ApiKey': config.apiKey },
    body: JSON.stringify({ query: 'query { me { id } }' }),
  }))
})

it.each([
  [401, '{}', 'unauthorized'],
  [403, '{}', 'unauthorized'],
  [200, '{"data":{"me":null},"errors":[{"message":"example"}]}', 'unauthorized'],
  [200, '{"data":{"me":{"id":"example"}},"errors":[{"message":"example-stashdb-key"}]}', 'invalid'],
  [200, '{"data":{"me":{"id":" "}}}', 'invalid'],
  [200, '<html></html>', 'invalid'],
  [503, '{}', 'unreachable'],
] as const)('拒绝异常响应 %i %s 且不透传错误原文', async (status, body, expected) => {
  request.mockResolvedValueOnce(new Response(body, { status }))
  await expect(client.testConnection(new AbortController().signal)).resolves.toBe(expected)
})

it('已取消时不发送密钥', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(client.testConnection(controller.signal)).resolves.toBe('unreachable')
  expect(request).not.toHaveBeenCalled()
})

it.each(['调用方取消', '请求超时'])('%s 时中止底层请求且不透传错误', async (reason) => {
  vi.useFakeTimers()
  const controller = new AbortController()
  request.mockImplementationOnce((_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error(config.apiKey)))
  }))

  const pending = client.testConnection(controller.signal)
  if (reason === '调用方取消')
    controller.abort()
  else
    vi.advanceTimersByTime(10000)

  await expect(pending).resolves.toBe('unreachable')
  expect(vi.getTimerCount()).toBe(0)
})

const HASH = '0123456789abcdef'
const SCENE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SCENE_ID = '22222222-2222-4222-8222-222222222222'
const PERFORMER_ID = '33333333-3333-4333-8333-333333333333'
const STUDIO_ID = '44444444-4444-4444-8444-444444444444'
const TAG_ID = '55555555-5555-4555-8555-555555555555'
const SCENE = {
  id: SCENE_ID,
  deleted: false,
  fingerprints: [{ hash: HASH, algorithm: 'OSHASH' }],
}

function respondWithScenes(scenes: unknown[]) {
  request.mockResolvedValueOnce(Response.json({ data: { findScenesBySceneFingerprints: [scenes] } }))
}

function lookup() {
  return client.findMovieByOshash(HASH, new AbortController().signal)
}

it('向已配置的端点发送 OSHASH，把唯一有效匹配转为 NFO 影片资料', async () => {
  respondWithScenes([
    { ...SCENE, deleted: true },
    {
      ...SCENE,
      id: OTHER_SCENE_ID,
      fingerprints: [{ hash: HASH, algorithm: 'PHASH' }],
    },
    {
      ...SCENE,
      title: ' 海边的一天 ',
      code: ' STUDIO-001 ',
      release_date: '2025-03-08',
      production_date: ' 2024-02 ',
      duration: 1350,
      details: '虚构的海边故事',
      director: '周舟',
      studio: { id: STUDIO_ID, name: '北岸工作室' },
      performers: [{
        as: '阿青',
        performer: {
          id: PERFORMER_ID,
          name: '林青',
          gender: 'FEMALE',
          images: [
            { url: 'https://stash.example.test.example.test/portrait.jpg' },
            { url: 'https://stash.example.test/images/portrait.jpg' },
          ],
        },
      }, {
        performer: { name: '许帆', gender: 'MALE' },
      }],
      tags: [
        { id: TAG_ID, name: ' 海边 ', description: ' 海岸边的故事。 ' },
        { name: '灯塔', description: '海上的指引。' },
        { id: 'invalid-id', name: '渡口', description: ' ' },
        { id: TAG_ID, name: ' ' },
      ],
      urls: [
        { url: ' https://film.example.test:443/film ', site: { name: ' 北岸影业 ' } },
        { url: 'https://film.example.test/film', site: { name: '重复链接' } },
        { url: 'https://film.example.test/collection', site: { name: '北岸影业' } },
        { url: 'http://catalog.example.test/film', site: { name: ' ' } },
        { url: '//film.example.test/relative' },
        { url: 'https:film.example.test/malformed' },
        { url: 'https://' },
        { url: 'https://example-user:example-pass@film.example.test/film' },
        { url: 'javascript:alert(1)' },
      ],
      images: [
        { url: 'javascript:alert(1)' },
        { url: 'https://stash.example.test/images/frame.jpg' },
        { url: 'https://stash.example.test/images/other.jpg' },
        { url: 'https://stash.example.test/images/frame.jpg' },
        { url: 'https://account@stash.example.test/images/frame.jpg' },
      ],
    },
  ])
  await expect(lookup()).resolves.toEqual({
    kind: 'movie',
    uniqueIds: [{ type: 'stashdb', value: SCENE_ID, default: true }],
    code: 'STUDIO-001',
    title: '海边的一天',
    premiered: '2025-03-08',
    productionDate: '2024-02',
    year: '2025',
    runtime: 23,
    plot: '虚构的海边故事',
    directors: [{ name: '周舟' }],
    studios: [{ name: '北岸工作室', url: `https://stash.example.test/studios/${STUDIO_ID}` }],
    actors: [{
      name: '阿青',
      url: `https://stash.example.test/performers/${PERFORMER_ID}`,
      thumb: 'https://stash.example.test/images/portrait.jpg',
      sex: 1,
    }, { name: '许帆', sex: 0 }],
    tags: [
      { name: '海边', url: `https://stash.example.test/tags/${TAG_ID}`, description: '海岸边的故事。' },
      { name: '灯塔', description: '海上的指引。' },
      { name: '渡口' },
    ],
    links: [
      { name: '北岸影业', url: 'https://film.example.test/film' },
      { name: '北岸影业', url: 'https://film.example.test/collection' },
      { name: 'catalog.example.test', url: 'http://catalog.example.test/film' },
    ],
    art: { fanart: [{ url: 'https://stash.example.test/images/frame.jpg' }, { url: 'https://stash.example.test/images/other.jpg' }] },
    provider: { name: 'StashDB', baseUrl: 'https://stash.example.test', detailUrl: `https://stash.example.test/scenes/${SCENE_ID}` },
  })
})

it('保留只有部分元数据的匹配', async () => {
  respondWithScenes([{
    ...SCENE,
    title: null,
    code: ' ',
    release_date: '2025-03',
    production_date: '2024',
    duration: null,
    studio: null,
    tags: [],
    images: [],
    performers: [
      { as: null, performer: { name: '示例演员' } },
      { performer: { name: '演员甲', gender: 'NON_BINARY' } },
      { performer: { name: '演员乙', gender: 'UNRECOGNIZED' } },
      { performer: { name: '演员丙', gender: 'TRANSGENDER_FEMALE' } },
      { performer: { name: '演员丁', gender: 'TRANSGENDER_MALE' } },
    ],
    urls: [{ url: 'ftp://film.example.test/film' }],
  }])
  await expect(lookup()).resolves.toMatchObject({
    uniqueIds: [{ type: 'stashdb', value: SCENE_ID }],
    code: undefined,
    title: undefined,
    premiered: undefined,
    productionDate: '2024',
    year: '2025',
    runtime: undefined,
    actors: [
      { name: '示例演员', sex: undefined },
      { name: '演员甲', sex: undefined },
      { name: '演员乙', sex: undefined },
      { name: '演员丙', sex: 1 },
      { name: '演员丁', sex: 0 },
    ],
    tags: undefined,
    links: undefined,
    art: undefined,
  })
})

it.each([
  { label: '无匹配', scenes: [] },
  { label: '无效或已删除的匹配', scenes: [null, { ...SCENE, id: '..' }, { ...SCENE, deleted: true }] },
  { label: '多个有效匹配', scenes: [SCENE, { ...SCENE, id: OTHER_SCENE_ID }] },
])('$label 时返回空值', async ({ scenes }) => {
  respondWithScenes(scenes)
  await expect(lookup()).resolves.toBeUndefined()
})

it('影片查询沿用连接检查的认证和重定向策略，只用指纹匹配', async () => {
  respondWithScenes([])
  await lookup()
  expect(request).toHaveBeenCalledExactlyOnceWith(config.endpoint, expect.objectContaining({
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-cache',
    headers: { 'Content-Type': 'application/json', 'ApiKey': config.apiKey },
  }))
  const body = JSON.parse(String(request.mock.calls[0]![1]?.body))
  expect(body.variables).toEqual({ fingerprints: [[{ hash: HASH, algorithm: 'OSHASH' }]] })
  expect(body.query).toContain('findScenesBySceneFingerprints')
  expect(body.query).toMatch(/\bcode\b/)
  expect(body.query).toMatch(/\bproduction_date\b/)
  expect(body.query).toMatch(/performer\s*\{[^}]*\bgender\b/)
  expect(body.query).toMatch(/tags\s*\{\s*id\s+name\s+description\s*\}/)
  expect(body.query).toMatch(/urls\s*\{\s*url\s+site\s*\{\s*name\s*\}\s*\}/)
})

it('拒绝带错误的部分结果，且不回显原始响应', async () => {
  request.mockResolvedValueOnce(Response.json({
    data: { findScenesBySceneFingerprints: [[SCENE]] },
    errors: [{ message: config.apiKey }],
  }))
  await expect(lookup()).rejects.toThrow('StashDB 响应异常，请检查「影片外部源」中的配置')
})
