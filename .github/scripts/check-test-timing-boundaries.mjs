import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const root = fileURLToPath(new URL('../../', import.meta.url))
const monkeyDir = `${root}apps/monkey`
const eslint = new ESLint({ cwd: root })
const mcpEslint = new ESLint({ cwd: `${root}packages/mcp` })
const monkeyEslint = new ESLint({ cwd: monkeyDir })

async function withCwd(dir, fn) {
  const previousCwd = process.cwd()
  process.chdir(dir)
  try {
    return await fn()
  }
  finally {
    process.chdir(previousCwd)
  }
}

async function messages(linter, source, filePath, ruleId, cwd) {
  const lint = () => linter.lintText(source, { filePath })
  const [result] = cwd ? await withCwd(cwd, lint) : await lint()
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return ruleId
    ? result.messages.filter(message => message.ruleId === ruleId)
    : result.messages.filter(message => message.ruleId === 'no-restricted-syntax' || message.ruleId === 'no-restricted-imports')
}

/** 历史反例：packages/mcp 测试直接 new Session / new RequestControl，被动触发真实节流等待，并用大 timeout 兜底。 */
const historicalLocalServer = `import { it } from 'vitest'
import { Session } from './session.ts'

const session = new Session('/tmp/dir')
it('slow', { timeout: 12_000 }, async () => {
  await session.logout()
})
`
for (const [linter, filePath] of [
  [eslint, 'packages/mcp/src/localServer.test.ts'],
  [mcpEslint, 'src/localServer.test.ts'],
]) {
  const errors = await messages(linter, historicalLocalServer, filePath, 'no-restricted-syntax')
  assert.deepEqual(errors.map(error => error.line), [4, 5])
  assert.match(errors[0].message, /createTestSession/)
  assert.match(errors[1].message, /timeout/)
}

const historicalControl = `import { RequestControl } from './requestControl.ts'

export const control = new RequestControl('/tmp/dir')
`
for (const [linter, filePath] of [
  [eslint, 'packages/mcp/src/runtime/nodeRequest.test.ts'],
  [mcpEslint, 'src/runtime/nodeRequest.test.ts'],
]) {
  const errors = await messages(linter, historicalControl, filePath, 'no-restricted-syntax')
  assert.deepEqual(errors.map(error => error.line), [3])
  assert.match(errors[0].message, /createTestControl/)
}

/** 全仓单测反例：导入 node:timers/promises、手写 >= 100ms 真实睡眠、以及多种形式调大单测 timeout。 */
const historicalTimersAndTimeouts = `import { setTimeout } from 'node:timers/promises'
import { describe, it } from 'vitest'

describe('suite', { timeout: 30_000 }, () => {
  it('sleeps', async () => {
    await setTimeout(100)
    await new Promise(resolve => globalThis.setTimeout(resolve, 1500))
  }, 15_000)

  it.each(['a'])('case %s', { timeout: 8_000 }, async () => {
    await new Promise(resolve => setTimeout(resolve, 200))
  })
})
`
for (const [linter, filePath, cwd] of [
  [eslint, 'apps/monkey/src/app/__tests__/sample.test.ts'],
  [monkeyEslint, 'src/app/__tests__/sample.test.ts', monkeyDir],
  [monkeyEslint, 'src/app/sample.test.ts', monkeyDir],
]) {
  const timerImports = await messages(linter, historicalTimersAndTimeouts, filePath, 'no-restricted-imports', cwd)
  assert.deepEqual(timerImports.map(error => error.line), [1])
  assert.match(timerImports[0].message, /node:timers\/promises/)

  const timingSyntax = await messages(linter, historicalTimersAndTimeouts, filePath, 'no-restricted-syntax', cwd)
  assert.deepEqual(timingSyntax.map(error => error.line), [4, 5, 7, 10, 11])
}

/** 合规写法：测试工厂/显式虚拟时钟、0ms 宏任务刷新、假时钟内定时回调、以及生产代码默认实时时钟。 */
const validMcpTest = `import { it } from 'vitest'
import { RequestControl } from './runtime/requestControl.ts'
import { Session } from './session.ts'
import { createTestControl, createTestSession, createVirtualClock } from './testing/clock.ts'

it('uses virtual clock', async () => {
  const clock = createVirtualClock()
  const a = createTestSession('/tmp/a')
  const b = createTestControl('/tmp/b')
  const c = new Session('/tmp/c', 'plain', clock)
  const d = new RequestControl('/tmp/d', clock)
  await new Promise(resolve => setTimeout(resolve, 0))
  void [a, b, c, d]
})
`
assert.deepEqual(await messages(eslint, validMcpTest, 'packages/mcp/src/sample.test.ts'), [])
assert.deepEqual(await messages(mcpEslint, validMcpTest, 'src/sample.test.ts'), [])

const validFakeTimersTest = `import { it, vi } from 'vitest'

it('uses fake timers', async () => {
  vi.useFakeTimers()
  const timer = setTimeout(() => {}, 30_000)
  await vi.advanceTimersByTimeAsync(30_000)
  clearTimeout(timer)
})
`
assert.deepEqual(await messages(eslint, validFakeTimersTest, 'apps/monkey/src/sample.test.ts'), [])
assert.deepEqual(await messages(monkeyEslint, validFakeTimersTest, 'src/app/__tests__/sample.test.ts', undefined, monkeyDir), [])

const validProductionServer = `import { Session } from './session.ts'

export const session = new Session('/tmp/prod', 'plain')
`
assert.deepEqual(await messages(eslint, validProductionServer, 'packages/mcp/src/server.ts'), [])

/** 校验当前已修复的真实测试文件通过规则，且无报错。 */
for (const filePath of [
  'packages/mcp/src/localServer.test.ts',
  'packages/mcp/src/uploads.test.ts',
  'packages/mcp/src/lanBridge.test.ts',
  'packages/mcp/src/stdio.test.ts',
  'packages/mcp/src/runtime/requestControl.test.ts',
  'apps/monkey/src/app/__tests__/captcha.test.ts',
]) {
  const current = await readFile(new URL(`../../${filePath}`, import.meta.url), 'utf8')
  assert.deepEqual(await messages(eslint, current, filePath), [], `${filePath} 存在未处理的测试时序告警`)
}

const monkeyCaptcha = await readFile(new URL('../../apps/monkey/src/app/__tests__/captcha.test.ts', import.meta.url), 'utf8')
assert.deepEqual(
  await messages(monkeyEslint, monkeyCaptcha, 'src/app/__tests__/captcha.test.ts', undefined, monkeyDir),
  [],
  'apps/monkey/src/app/__tests__/captcha.test.ts 在 apps/monkey ESLint 配置下存在未处理的测试时序告警',
)

console.log('测试时序边界检查通过：历史真实节流等待、长睡眠与放大 timeout 均被拒绝，当前测试与生产代码合规。')
