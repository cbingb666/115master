import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import process from 'node:process'
import { gzipSync } from 'node:zlib'

const [bangumiPath, offlinePath] = process.argv.slice(2)
if (!bangumiPath || !offlinePath)
  throw new Error('Usage: node scripts/build-anime-title-index.mjs <bangumi-data-0.3.242.json> <anime-offline-database-2026-27.json>')

const output = new URL('../third-party/anime-index/', import.meta.url)
const manifest = new URL('../apps/monkey/src/adapters/movieSource/animeIndexManifest.json', import.meta.url)
const bangumi = JSON.parse(await readFile(bangumiPath, 'utf8'))
const offline = JSON.parse(await readFile(offlinePath, 'utf8'))

function entry(aliases, year, format, rawIds) {
  const titles = [...new Set(aliases.filter(value => typeof value === 'string' && value.trim() && value.length <= 500).map(value => value.trim()))].slice(0, 512)
  const ids = Object.fromEntries(Object.entries(rawIds).filter(([, id]) => /^[1-9]\d{0,8}$/.test(id ?? '')))
  return titles.length && Object.keys(ids).length
    ? [titles, Number.isInteger(year) && year >= 1900 && year <= 2099 ? year : null, format, ids]
    : undefined
}

const datasets = [
  {
    source: 'bangumi-data',
    version: '0.3.242',
    entries: bangumi.items.map((item) => {
      const sites = Object.fromEntries(item.sites.map(site => [site.site, site.id]))
      return entry([item.title, ...Object.values(item.titleTranslate ?? {}).flat()], Number(item.begin?.slice(0, 4)), item.type === 'tv' || item.type === 'web' ? 'series' : item.type === 'movie' ? 'movie' : 'other', { bangumi: sites.bangumi, anilist: sites.aniList, mal: sites.mal })
    }).filter(Boolean),
  },
  {
    source: 'anime-offline-database',
    version: '2026-27',
    entries: offline.data.map((item) => {
      const anilist = item.sources.find(url => /^https:\/\/anilist\.co\/anime\/\d+$/.test(url))?.split('/').pop()
      const mal = item.sources.find(url => /^https:\/\/myanimelist\.net\/anime\/\d+$/.test(url))?.split('/').pop()
      return entry([item.title, ...item.synonyms], item.animeSeason?.year, item.type === 'TV' || item.type === 'ONA' ? 'series' : item.type === 'MOVIE' ? 'movie' : 'other', { anilist, mal })
    }).filter(Boolean),
  },
]

await mkdir(output, { recursive: true })
const entries = []
for (const dataset of datasets) {
  const file = `${dataset.source}-${dataset.version}.json.gz`
  const bytes = gzipSync(JSON.stringify({ schema: 1, ...dataset }), { level: 9 })
  await writeFile(new URL(file, output), bytes)
  entries.push({ source: dataset.source, version: dataset.version, file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
}
await writeFile(manifest, `${JSON.stringify(entries, null, 2)}\n`)
