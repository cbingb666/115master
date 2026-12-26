import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { gunzipSync } from 'node:zlib'
import { identifyMedia } from '@115master/movie-code'
import * as source from '@115master/movie-source'

const samples = [
  { file: '星际穿越 (2014).mkv', category: 'movie', provider: 'Cinemeta', id: 'tt0816692' },
  { file: '寄生虫 (2019).mkv', category: 'movie', provider: 'Cinemeta', id: 'tt6751668' },
  { file: 'Dune (2021).mkv', category: 'movie', provider: 'Cinemeta', id: 'tt1160419' },
  { file: '绝命毒师 (2008) S01E01.mkv', category: 'tv_episode', provider: 'Cinemeta', id: 'tt0903747' },
  { file: '黑镜 (2011) S02E01.mkv', category: 'tv_episode', provider: 'Cinemeta', id: 'tt2085059' },
  { file: 'The Office (2005) S01E01.mkv', category: 'tv_episode', provider: 'Cinemeta', id: 'tt0386676' },
  { file: '葬送的芙莉莲 (2023) S01E01.mkv', category: 'anime', provider: 'AniList', id: '154587' },
  { file: '死亡笔记 (2006) S01E01.mkv', category: 'anime', provider: 'AniList', id: '1535' },
  { file: 'Mob Psycho 100 II (2019) S02E01.mkv', category: 'anime', provider: 'AniList', id: '101338' },
]

const requests = []
const blocked = new Set()
const candidate = process.argv.includes('--candidate')
const animeIndexes = candidate
  ? await Promise.all([
      ['bangumi-data', '0.3.242'],
      ['anime-offline-database', '2026-27'],
    ].map(async ([source, version]) => ({
      source,
      version,
      load: async () => JSON.parse(gunzipSync(await readFile(new URL(`../../third-party/anime-index/${source}-${version}.json.gz`, import.meta.url))).toString()),
    })))
  : undefined
let sampleFile
async function transport(url, init) {
  const host = new URL(url).hostname
  if (blocked.has(host))
    throw new Error(`${host} stopped after a rate-limit response`)
  const start = performance.now()
  const timeout = AbortSignal.timeout(init.timeout ?? 5_000)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  let status
  try {
    const response = await fetch(url, { ...init, signal })
    status = response.status
    if ([403, 418, 429, 503].includes(status))
      blocked.add(host)
    return response
  }
  finally {
    requests.push({ file: sampleFile, host, status: status ?? 'transport error', elapsedMs: Math.round(performance.now() - start) })
  }
}

const engine = source.createScraperEngine({
  config: {
    getSnapshot: () => ({
      javOrigins: source.DEFAULT_JAV_ORIGINS,
      stashDB: { apiKey: '', endpoint: '' },
      thePornDB: { apiKey: '' },
    }),
  },
  transports: { anonymous: transport, bounded: transport, credential: transport },
  cache: { cache: source.createMemoryKeyValueCache(), ttlMs: 86_400_000, negativeTtlMs: 600_000 },
  ...(candidate ? { titleIdentity: { wikidata: true, animeIndexes } } : {}),
})

const indexStarted = performance.now()
await engine.refreshTitleIndexes?.()
const indexLoadMs = Math.round(performance.now() - indexStarted)
const results = []
for (const phase of ['cold', 'warm']) {
  for (const { file, category, provider, id } of samples) {
    sampleFile = file
    const identity = identifyMedia({ filename: file })
    identity.parsed.category = category
    const outcome = await engine.scrapeOne({
      input: { identity, fileName: file },
      policy: { version: 1, nfoEnabled: true, enabledSources: [provider], categoryOrders: source.createDefaultCategorySourceOrders() },
      priority: 2,
      signal: new AbortController().signal,
    })
    const actual = outcome.status === 'matched' ? outcome.result.movie.uniqueIds?.[0]?.value : undefined
    results.push({ phase, file, category, provider, expected: id, actual, result: actual === id ? 'hit' : outcome.status === 'matched' ? 'wrong' : 'miss', elapsedMs: outcome.elapsedMs })
  }
}
engine.dispose()
process.stdout.write(`${JSON.stringify({ indexLoadMs, results, requests }, null, 2)}\n`)
