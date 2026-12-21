import assert from 'node:assert/strict'
import { globSync } from 'node:fs'
import { dirname, join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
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

async function lintRestricted(linter, source, filePath, ruleId) {
  const [result] = await linter.lintText(source, { filePath })
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return ruleId
    ? result.messages.filter(message => message.ruleId === ruleId)
    : result.messages.filter(message => message.ruleId === 'no-restricted-syntax' || message.ruleId === 'no-restricted-imports')
}

test('115master/cdn-guards 拒绝历史 CDN 硬编码、vite-plugin-monkey cdn 导入与裸远程动态 import', async () => {
  const rootEslint = new ESLint({ cwd: root })
  const sharedEslint = new ESLint({ cwd: join(root, 'packages/shared') })

  const hardcodedLibmedia = `export const libmediaBase = 'https://fastly.jsdelivr.net/npm/@cbingb666/libmedia@1.3.4'\n`
  const libmediaErrors = await lintRestricted(rootEslint, hardcodedLibmedia, 'packages/player-drivers/src/libmedia.ts', 'no-restricted-syntax')
  assert.deepEqual(libmediaErrors.map(error => error.line), [1])
  assert.match(libmediaErrors[0].message, /@115master\/shared\/cdn/)
  assert.match(libmediaErrors[0].message, /npmCdnUrl/)

  const hardcodedMediaPipe = `export const skinModel = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite'\n`
  const mediaPipeErrors = await lintRestricted(rootEslint, hardcodedMediaPipe, 'packages/player-features/src/videoColor/beauty/skin.worker.ts', 'no-restricted-syntax')
  assert.deepEqual(mediaPipeErrors.map(error => error.line), [1])
  assert.match(mediaPipeErrors[0].message, /EXTERNAL_CDN_ASSETS/)

  const hardcodedTemplatesAndHosts = `export const urls = [
  \`https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@\${version}\`,
  'https://cdn.jsdelivr.net/npm/foo@1.0.0',
  'https://example.jsdelivr.net/npm/foo@1.0.0',
  'https://unpkg.com/foo@1.0.0',
  'https://cdnjs.cloudflare.com/ajax/libs/foo/1.0.0/foo.min.js',
  'https://esm.sh/foo@1.0.0',
  'https://esm.run/chardet@2.2.0',
  'https://cdn.bootcdn.net/ajax/libs/foo/1.0.0/foo.min.js',
  'https://raw.githubusercontent.com/gfriends/gfriends/master/Filetree.json',
]\n`
  const hostErrors = await lintRestricted(rootEslint, hardcodedTemplatesAndHosts, 'apps/monkey/src/app/index.ts', 'no-restricted-syntax')
  assert.deepEqual(hostErrors.map(error => error.line), [2, 3, 4, 5, 6, 7, 8, 9, 10])

  const monkeyCdnImport = `import monkey, { cdn } from 'vite-plugin-monkey'\nexport default [monkey, cdn]\n`
  const monkeyImportErrors = await lintRestricted(rootEslint, monkeyCdnImport, 'apps/monkey/vite.config.ts', 'no-restricted-imports')
  assert.deepEqual(monkeyImportErrors.map(error => error.line), [1])
  assert.match(monkeyImportErrors[0].message, /@115master\/shared\/cdn/)
  assert.match(monkeyImportErrors[0].message, /pinnedCdn/)

  const rawDynamicImport = `export function load(mediaPipeModuleUrl: string) {
  return [
    import(/* @vite-ignore */ mediaPipeModuleUrl),
    import('https://esm.run/chardet@2.2.0'),
    import('https://example.com/mod.js'),
    import('//example.com/mod.js'),
    import('data:text/javascript,export default 1'),
    import('blob:https://example.com/uuid'),
    import(\`https://example.com/static.js\`),
    import(\`data:text/javascript,export default 1\`),
  ]
}\n`
  const dynamicImportErrors = await lintRestricted(rootEslint, rawDynamicImport, 'packages/player-features/src/videoColor/beauty/skin.worker.ts', 'no-restricted-syntax')
  const rawDynamicImportErrors = dynamicImportErrors.filter(error => /createCdnModuleLoader/.test(error.message))
  assert.deepEqual(rawDynamicImportErrors.map(error => error.line), [3, 4, 5, 6, 7, 8, 9, 10])
  assert.match(rawDynamicImportErrors[0].message, /createCdnBlobModuleLoader/)
  const esmRunHostErrors = dynamicImportErrors.filter(error => error.line === 4 && /npmCdnUrl/.test(error.message))
  assert.equal(esmRunHostErrors.length, 1)

  /** 仅 packages/shared/src/cdn/** 豁免；其他目录与非 cdn 文件仍受约束。 */
  const sharedOtherErrors = await lintRestricted(sharedEslint, hardcodedLibmedia, 'src/index.ts', 'no-restricted-syntax')
  assert.deepEqual(sharedOtherErrors.map(error => error.line), [1])
  const otherPkgCdnErrors = await lintRestricted(rootEslint, hardcodedLibmedia, 'packages/utils/src/cdn/origins.mts', 'no-restricted-syntax')
  assert.deepEqual(otherPkgCdnErrors.map(error => error.line), [1])
})

test('115master/cdn-guards 放行合法动态导入、@115master/shared/cdn 内部与测试文件，并保留基础语法限制', async () => {
  const rootEslint = new ESLint({ cwd: root })
  const sharedEslint = new ESLint({ cwd: join(root, 'packages/shared') })

  const validLocalImports = `export function loadIcon(file: string) {
  return [
    import(\`./custom/\${file}.svg\`),
    import(\`../custom/\${file}.svg\`),
    import('./local.js'),
    import('chardet'),
  ]
}\n`
  assert.deepEqual(await lintRestricted(rootEslint, validLocalImports, 'apps/monkey/src/icons/icon.tsx'), [])

  const sharedCdnSource = `export const CDN_BASE_URL = 'https://fastly.jsdelivr.net'
export const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite'
export function load(moduleUrl: string) {
  return import(/* @vite-ignore */ moduleUrl)
}\n`
  assert.deepEqual(await lintRestricted(rootEslint, sharedCdnSource, 'packages/shared/src/cdn/origins.ts'), [])
  assert.deepEqual(await lintRestricted(sharedEslint, sharedCdnSource, 'src/cdn/origins.ts'), [])

  /** plugins 目录豁免动态 import，但仍拦截硬编码 CDN 与 vite-plugin-monkey cdn 导入。 */
  const pluginDynamicImport = `export function loadPlugin(specifier: string) {
  return import(specifier)
}\n`
  assert.deepEqual(await lintRestricted(rootEslint, pluginDynamicImport, 'apps/monkey/plugins/custom.ts'), [])
  const pluginHardcodedCdn = `export const url = 'https://fastly.jsdelivr.net/gh/cbingb666/115master@cdn-v1.0.0/vendor.js'\n`
  const pluginHardcodedErrors = await lintRestricted(rootEslint, pluginHardcodedCdn, 'apps/monkey/plugins/cdn-vendor.ts', 'no-restricted-syntax')
  assert.deepEqual(pluginHardcodedErrors.map(error => error.line), [1])

  // 测试文件豁免 CDN 规则，不误伤测试夹具与测试时序规则。
  assert.deepEqual(await lintRestricted(rootEslint, sharedCdnSource, 'packages/player-drivers/tests/useAvPlayerCore.test.ts'), [])
  assert.deepEqual(await lintRestricted(rootEslint, sharedCdnSource, 'apps/monkey/src/utils/__tests__/encoding.test.ts'), [])

  /** 保留 BASE_RESTRICTED_SYNTAX（如 const enum），未被 115master/cdn-guards 覆盖丢失。 */
  const baseSyntaxViolation = `export const enum Status {
  Ready = 1,
}\n`
  const normalSourceErrors = await lintRestricted(rootEslint, baseSyntaxViolation, 'apps/monkey/src/app/index.ts', 'no-restricted-syntax')
  assert.deepEqual(normalSourceErrors.map(error => error.line), [1])
  const sharedCdnBaseErrors = await lintRestricted(sharedEslint, baseSyntaxViolation, 'src/cdn/origins.ts', 'no-restricted-syntax')
  assert.deepEqual(sharedCdnBaseErrors.map(error => error.line), [1])
})

test('Oxlint 接管的常规规则在 ESLint 中自动关闭，避免重复扫描且不削弱仓库守卫', async () => {
  const rootEslint = new ESLint({ cwd: root })
  const tsConfig = await rootEslint.calculateConfigForFile('apps/monkey/src/app/index.ts')
  const testConfig = await rootEslint.calculateConfigForFile('apps/monkey/src/app/index.test.ts')
  const vueConfig = await rootEslint.calculateConfigForFile('apps/monkey/src/app/App.vue')

  for (const migratedRule of [
    'eqeqeq',
    'prefer-const',
    'import/first',
    'unicorn/prefer-node-protocol',
    'ts/explicit-member-accessibility',
    'ts/no-require-imports',
    'ts/consistent-type-imports',
  ]) {
    assert.equal(tsConfig.rules[migratedRule]?.[0] ?? 0, 0, `常规规则 ${migratedRule} 应由 Oxlint 接管并在 ESLint 中关闭`)
  }

  // .vue 模板绑定依赖 ESLint 识别，ts/consistent-type-imports 在 .vue 中保留开启
  assert.notEqual(vueConfig.rules['ts/consistent-type-imports']?.[0] ?? 0, 0)
  assert.equal(vueConfig.rules['vue/valid-define-props']?.[0] ?? 0, 0)

  // 单测常规规则迁至 Oxlint vitest 插件
  for (const migratedTestRule of ['test/consistent-test-it', 'test/no-only-tests', 'test/no-import-node-test'])
    assert.equal(testConfig.rules[migratedTestRule]?.[0] ?? 0, 0, `测试规则 ${migratedTestRule} 应由 Oxlint 接管并在 ESLint 中关闭`)

  // 仓库核心架构守卫仍保留在 ESLint
  for (const guardRule of ['no-restricted-syntax', 'no-restricted-imports', 'ts/consistent-type-exports'])
    assert.equal(tsConfig.rules[guardRule]?.[0], 2, `架构守卫 ${guardRule} 必须在 ESLint 中保持 error`)
})

// 放在最后：apps/monkey/eslint.config.js 会通过 baseConfig.append(...) 在当前进程内向共享 composer 追加包专属规则。
test('消费包保留共享 ESLint 语法限制', async () => {
  const rule = 'no-restricted-syntax'
  const shared = await new ESLint({ cwd: root }).calculateConfigForFile('src/index.ts')
  for (const file of globSync('{apps,packages}/*/eslint.config.js', { cwd: root })) {
    const eslint = new ESLint({ cwd: dirname(join(root, file)) })
    const config = await eslint.calculateConfigForFile('src/index.ts')
    assert.partialDeepStrictEqual(config.rules[rule], shared.rules[rule], `${file} 请用 baseConfig.append(...) 添加包专属规则，保留共享语法限制`)
  }
})
