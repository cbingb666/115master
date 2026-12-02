import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
/** fb7bc9d8^:apps/monkey/src/utils/cache/index.ts；f357dbbf7 引入。 */
const historicalCache = `export { actressFaceCache, ActressFaceData } from './actressFaceCache'
export { STORE_NAME } from './const'
export { GMRequestCache, GMRequestCacheItem, SerializableResponse } from './gmRequestCache'
export { imageCache } from './imageCache'
export { javCache } from './javCache'
export { SubtitleCache, subtitleCache } from './subtitleCache'
export { SubtitlePreference, subtitlePreference } from './subtitlePreference'
export { videoCoverCache } from './videoCoverCache'
`

for (const [filePath, source, lines] of [
  ['packages/player-ui/src/events/index.ts', historicalEvents, [5]],
  ['apps/monkey/src/utils/cache/index.ts', historicalCache, [1, 3, 7]],
]) {
  const errors = await messages(eslint, source, filePath, typeRule)
  assert.deepEqual(errors.map(error => error.line), lines)
  for (const error of errors)
    assert.match(error.message, /export type/)
  const current = await readFile(new URL(`../../${filePath}`, import.meta.url), 'utf8')
  assert.deepEqual(await messages(eslint, current, filePath, typeRule), [])
}

console.log('导出边界检查通过：历史星号导出与纯类型值导出被拒绝，当前导出可用。')
