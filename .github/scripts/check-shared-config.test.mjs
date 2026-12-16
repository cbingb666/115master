import assert from 'node:assert/strict'
import { globSync } from 'node:fs'
import { dirname, join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import ts from 'typescript'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('消费包保留共享 TypeScript 检查', () => {
  const { compilerOptions } = ts.readConfigFile(join(root, 'packages/tsconfig/base.json'), ts.sys.readFile).config
  const checks = ['strict', 'noFallthroughCasesInSwitch', 'noImplicitAny', 'noUnusedLocals', 'noUnusedParameters', 'noUncheckedSideEffectImports', 'forceConsistentCasingInFileNames']
  for (const file of globSync('{apps,packages}/*/tsconfig*.json', { cwd: root })) {
    const config = ts.getParsedCommandLineOfConfigFile(join(root, file), {}, ts.sys)
    if (config.projectReferences && !config.fileNames.length)
      continue
    for (const key of checks)
      assert.equal(config.options[key], compilerOptions[key], `${file} 请从 @115master/tsconfig 继承 ${key}`)
  }
})

test('消费包保留共享 ESLint 语法限制', async () => {
  const rule = 'no-restricted-syntax'
  const shared = await new ESLint({ cwd: root }).calculateConfigForFile('src/index.ts')
  for (const file of globSync('{apps,packages}/*/eslint.config.js', { cwd: root })) {
    const eslint = new ESLint({ cwd: dirname(join(root, file)) })
    const config = await eslint.calculateConfigForFile('src/index.ts')
    assert.partialDeepStrictEqual(config.rules[rule], shared.rules[rule], `${file} 请用 baseConfig.append(...) 添加包专属规则，保留共享语法限制`)
  }
})
