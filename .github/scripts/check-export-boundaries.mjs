import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const root = fileURLToPath(new URL('../../', import.meta.url))
const eslint = new ESLint({ cwd: root })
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

async function messages(linter, source, filePath) {
  const [result] = await linter.lintText(source, { filePath })
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return result.messages.filter(message => message.ruleId === rule)
}

const videoErrors = await messages(eslint, historicalVideo, 'packages/drive115/src/clients/video/index.ts')
assert.deepEqual(videoErrors.map(error => error.line), [2, 3, 6, 7])
for (const error of videoErrors)
  assert.match(error.message, /export \* as namespace/)

/** 60ff3a32 added another wildcard after the earlier correction. */
const historicalFilter = 'export * from \'./TagFilterSelector\'\n'
assert.equal((await messages(eslint, historicalFilter, 'apps/monkey/src/components/index.ts')).length, 1)
const drive = new ESLint({ cwd: `${root}packages/drive115` })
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

console.log('导出边界检查通过：历史星号导出被拒绝，显式导出与命名空间导出可用。')
