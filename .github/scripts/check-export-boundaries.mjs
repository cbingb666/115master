import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const root = fileURLToPath(new URL('../../', import.meta.url))
/** Keep project type information when lintText checks the same path repeatedly in CI. */
const overrideConfig = {
  languageOptions: {
    parserOptions: { disallowAutomaticSingleRunInference: true },
  },
}
const eslint = new ESLint({ cwd: root, overrideConfig })
const rule = 'no-restricted-syntax'

/** 874d8f56^:packages/drive115/src/clients/video/index.ts */
const historicalVideo = `export { VideoApiClient } from './client.ts'
export * from './constant.ts'
export type * from './model.ts'
export type * as Req from './req.ts'
export type * as Res from './res.ts'
export * from './schema.ts'
export * from './url.ts'
`

async function messages(linter, source, filePath, ruleId = rule) {
  const [result] = await linter.lintText(source, { filePath })
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return result.messages.filter(message => message.ruleId === ruleId)
}

const videoErrors = await messages(eslint, historicalVideo, 'packages/drive115/src/clients/video/index.ts')
assert.deepEqual(videoErrors.map(error => error.line), [2, 3, 6, 7])
for (const error of videoErrors)
  assert.match(error.message, /export \* as namespace/)

/** 60ff3a32 added another wildcard after the earlier correction. */
const historicalFilter = 'export * from \'./TagFilterSelector\'\n'
assert.equal((await messages(eslint, historicalFilter, 'apps/monkey/src/components/index.ts')).length, 1)
const drive = new ESLint({ cwd: `${root}packages/drive115`, overrideConfig })
assert.deepEqual((await messages(drive, historicalVideo, 'src/clients/video/index.ts')).map(error => error.line), [2, 3, 6, 7])

for (const source of [
  'export { VideoApiClient } from \'./client.ts\'\n',
  'export type { VideoInfo } from \'./model.ts\'\n',
  'export * as Schema from \'./schema.ts\'\n',
  'export type * as Req from \'./req.ts\'\n',
]) {
  assert.deepEqual(await messages(eslint, source, 'packages/drive115/src/clients/video/index.ts'), [])
}

// Shared rules must not replace antfu's existing syntax restrictions.
assert.equal((await messages(eslint, 'const enum Unsafe { Value }\n', 'packages/utils/src/index.ts')).length, 1)
assert.equal((await messages(eslint, 'export = value\n', 'packages/utils/src/index.ts')).length, 1)

const typeRule = 'ts/consistent-type-exports'
/** fb7bc9d8^:apps/monkey/src/components/XPlayer/events/index.ts；0f4c2970d 引入。 */
const historicalEvents = `export {
  EVENTS,
} from './events.const'

export {
  Events,
} from './events.types'

export {
  EventMitt,
} from '@115master/player-session'
`
/** 反例：apps/monkey/src/utils/cache/index.ts 混用值导出与类型导出（原 fb7bc9d8^ 案例随两层缓存重构同步模块名）。 */
const historicalCache = `export { CACHE_LAYER_INFO, CacheLayerId } from './cacheManagement'
export { CACHE_DB_NAME } from './const'
export { HttpRequestCache, SerializableResponse } from './httpCache'
export { dataCache, imageCache } from './twoLayerCache'
export { ensureLegacyCachePurged, PurgeLegacyCacheResult } from './purgeLegacyCache'
export { SubtitlePreference, subtitlePreference } from './subtitlePreference'
`

for (const [filePath, source, lines] of [
  ['packages/player-ui/src/events/index.ts', historicalEvents, [5]],
  ['apps/monkey/src/utils/cache/index.ts', historicalCache, [1, 3, 5, 6]],
]) {
  const errors = await messages(eslint, source, filePath, typeRule)
  assert.deepEqual(errors.map(error => error.line), lines)
  for (const error of errors)
    assert.match(error.message, /export type/)
  const current = await readFile(new URL(`../../${filePath}`, import.meta.url), 'utf8')
  assert.deepEqual(await messages(eslint, current, filePath, typeRule), [])
}

const importRule = 'no-restricted-imports'
const badImports = [
  'import { getAvNumber } from \'../../../../packages/movie-code/src/code/index.ts\'\nexport const x = getAvNumber\n',
  'import { getAvNumber } from \'@115master/movie-code/src/code/index.ts\'\nexport const x = getAvNumber\n',
]
for (const badImport of badImports) {
  assert.equal((await messages(eslint, badImport, 'apps/monkey/src/pages/video/VideoPage.tsx', importRule)).length, 1)
  assert.equal((await messages(eslint, badImport, 'scripts/theporndb.mjs', importRule)).length, 1)
}

const previousCwd = process.cwd()
process.chdir(`${root}apps/monkey`)
try {
  const monkey = new ESLint({ cwd: `${root}apps/monkey`, overrideConfig })
  for (const badImport of badImports)
    assert.equal((await messages(monkey, badImport, 'src/pages/video/VideoPage.tsx', importRule)).length, 1)
  assert.deepEqual(
    await messages(monkey, 'import { identifyMedia } from \'@115master/movie-code\'\nexport const x = identifyMedia\n', 'src/pages/video/VideoPage.tsx', importRule),
    [],
  )
}
finally {
  process.chdir(previousCwd)
}

const movieCodeLinter = new ESLint({ cwd: `${root}packages/movie-code`, overrideConfig })
for (const forbiddenDep of [
  'import dayjs from \'dayjs\'\nexport const x = dayjs\n',
  'import { time } from \'@115master/utils\'\nexport const x = time\n',
]) {
  assert.equal((await messages(eslint, forbiddenDep, 'packages/movie-code/src/index.ts', importRule)).length, 1)
  assert.equal((await messages(movieCodeLinter, forbiddenDep, 'src/index.ts', importRule)).length, 1)
}
assert.deepEqual(
  await messages(movieCodeLinter, 'import { getSeries } from \'./code/index.ts\'\nexport { getSeries }\n', 'src/index.ts', importRule),
  [],
)

const mediaLibraryLinter = new ESLint({ cwd: `${root}packages/media-library`, overrideConfig })
for (const forbiddenSource of [
  'import { ref } from \'vue\'\nexport const x = ref\n',
  'import { GM_xmlhttpRequest } from \'vite-plugin-monkey/dist/client\'\nexport const x = GM_xmlhttpRequest\n',
]) {
  assert.equal((await messages(mediaLibraryLinter, forbiddenSource, 'src/index.ts', importRule)).length, 1)
}
for (const forbiddenGlobal of [
  'export const host = window.location\n',
  'export const el = document.body\n',
]) {
  assert.equal((await messages(mediaLibraryLinter, forbiddenGlobal, 'src/index.ts', 'no-restricted-globals')).length, 1)
}
assert.deepEqual(
  await messages(mediaLibraryLinter, 'import { parseMediaIdentity } from \'@115master/movie-code\'\nexport const x = parseMediaIdentity\n', 'src/index.ts', importRule),
  [],
)

const fileIndexLinter = new ESLint({ cwd: `${root}packages/file-index`, overrideConfig })
for (const forbiddenDep of [
  'import { identifyMedia } from \'@115master/movie-code\'\nexport const x = identifyMedia\n',
  'import { createMovieScraperService } from \'@115master/movie-source\'\nexport const x = createMovieScraperService\n',
  'import { ref } from \'vue\'\nexport const x = ref\n',
  'import Database from \'better-sqlite3\'\nexport const x = Database\n',
]) {
  assert.equal((await messages(fileIndexLinter, forbiddenDep, 'src/index.ts', importRule)).length, 1)
}
for (const forbiddenGlobal of [
  'export const host = window.location\n',
  'export const el = document.body\n',
  'export const db = indexedDB\n',
]) {
  assert.equal((await messages(fileIndexLinter, forbiddenGlobal, 'src/engine.ts', 'no-restricted-globals')).length, 1)
}
assert.deepEqual(
  await messages(fileIndexLinter, 'export const ok = 1\n', 'src/engine.ts', importRule),
  [],
)

console.log('导出与导入边界检查通过：历史星号导出、纯类型值导出、跨包深路径导入、@115master/movie-code 与 @115master/file-index 零依赖边界及 @115master/media-library 无 UI 边界均已生效，当前导出可用。')
