import { fileURLToPath } from 'node:url'
import { antfu } from '@antfu/eslint-config'
import oxlint from 'eslint-plugin-oxlint'

const OXLINT_CONFIG_PATH = fileURLToPath(new URL('../../.oxlintrc.json', import.meta.url))

/**
 * 仓库架构守卫与类型导出规则保留在 ESLint，禁止被 Oxlint 禁用层关闭。
 */
const ESLINT_GUARD_RULES = new Set([
  'no-restricted-globals',
  'no-restricted-imports',
  'no-restricted-properties',
  'no-restricted-syntax',
  'ts/consistent-type-exports',
])

/**
 * @antfu/eslint-config 将部分插件重命名，需要将 eslint-plugin-oxlint 生成的规则前缀映射对齐，
 * 避免同一规则在 Oxlint 与 ESLint 之间重复执行。
 */
const OXLINT_RULE_PREFIX_MAP = [
  ['@typescript-eslint/', 'ts/'],
  ['n/', 'node/'],
  ['vitest/', 'test/'],
  ['import-x/', 'import/'],
]

const REGISTERED_ANTFU_PLUGINS = new Set([
  'import',
  'jsdoc',
  'node',
  'ts',
  'vue',
])

function remapOxlintRuleName(ruleName) {
  for (const [from, to] of OXLINT_RULE_PREFIX_MAP) {
    if (ruleName.startsWith(from))
      return `${to}${ruleName.slice(from.length)}`
  }
  return ruleName
}

function buildOxlintDisableConfigs() {
  const generated = oxlint.buildFromOxlintConfigFile(OXLINT_CONFIG_PATH)
  const result = []

  for (const config of generated) {
    // 忽略项由 baseConfig 自身管理，避免全局 ignore 影响 ESLint 测试与非 JS/TS 文件检查。
    if (!config.rules || Object.keys(config.rules).length === 0)
      continue

    const remappedRules = {}
    for (const [ruleName, severity] of Object.entries(config.rules)) {
      const targetName = remapOxlintRuleName(ruleName)
      if (ESLINT_GUARD_RULES.has(targetName))
        continue
      const slash = targetName.indexOf('/')
      if (slash !== -1 && !REGISTERED_ANTFU_PLUGINS.has(targetName.slice(0, slash)))
        continue
      remappedRules[targetName] = severity
    }

    if (Object.keys(remappedRules).length === 0)
      continue

    result.push({
      ...config,
      rules: remappedRules,
    })
  }

  return result
}

const OXLINT_DISABLE_CONFIGS = buildOxlintDisableConfigs()

const NO_MIDDOT_JSX_SEPARATOR_MESSAGE = '禁止在 JSX 中使用独立的 · 分隔符节点，改用间距、排版层级或对齐区分信息。'
const NO_TEST_TIMERS_PROMISES_MESSAGE = '单元测试禁止导入 node:timers/promises 进行真实等待，请使用 vi.useFakeTimers()、虚拟时钟或事件/条件等待；确需真实跨进程或子进程等待时请按行使用 eslint-disable-next-line 并说明原因。'
const NO_TEST_LONG_SLEEP_MESSAGE = '单元测试禁止使用 >= 100ms 的真实 setTimeout 睡眠，请改用 vi.useFakeTimers()、虚拟时钟或 vi.waitFor / 确定性事件等待；确需真实等待请按行使用 eslint-disable-next-line 并说明原因。'
const NO_TEST_INFLATED_TIMEOUT_MESSAGE = '禁止通过调大单测 timeout（> 5000ms）掩盖真实时钟等待或慢测试，请改用虚拟时钟、vi.useFakeTimers() 或拆分用例；真实子进程等集成测试请按行使用 eslint-disable-next-line 并说明原因。'
const NO_MCP_REAL_CLOCK_SESSION_MESSAGE = 'packages/mcp 测试请使用 createTestSession(...)（来自 src/testing/clock.ts）注入虚拟时钟，避免触发 RequestControl 真实节流等待；确需真实时钟请按行使用 eslint-disable-next-line 并说明原因。'
const NO_MCP_REAL_CLOCK_CONTROL_MESSAGE = 'packages/mcp 测试请使用 createTestControl(...)（来自 src/testing/clock.ts）或显式传入虚拟 clock，避免触发真实节流等待；确需真实时钟请按行使用 eslint-disable-next-line 并说明原因。'
const NO_MONKEY_CDN_IMPORT_MESSAGE = '禁止直接从 vite-plugin-monkey 导入 cdn，请统一使用 @115master/shared/cdn 中的 npmCdnUrl + withSriHash，并经由 pinnedCdn 生成带 SRI 校验的固定版本 CDN 地址。'
const NO_HARDCODED_CDN_HOST_MESSAGE = '禁止硬编码第三方 CDN 域名或 MediaPipe 模型地址，请统一使用 @115master/shared/cdn（CDN_BASE_URL、CDN_HOST、npmCdnUrl、githubCdnUrl、EXTERNAL_CDN_ASSETS）；确需兜底或回退镜像时请按行使用 eslint-disable-next-line 并说明原因。'
const NO_RAW_DYNAMIC_IMPORT_MESSAGE = '禁止直接编写非相对路径的动态 import(...)，加载远程 CDN 模块请统一使用 @115master/shared/cdn 中的 createCdnModuleLoader 或 createCdnBlobModuleLoader；确需本地特殊动态加载时请按行使用 eslint-disable-next-line 并说明原因。'
const NO_DEEP_PACKAGE_SRC_IMPORT_MESSAGE = '禁止跨包深路径导入 packages/*/src/*，请通过目标包的公开 exports 入口导入。'
const NO_MOVIE_CODE_RUNTIME_DEPENDENCY_MESSAGE = '@115master/movie-code 源码禁止引入任何外部或内部运行时依赖，仅允许相对路径导入包内模块。'

export const DEEP_PACKAGE_IMPORT_PATTERNS = [
  {
    regex: '(?:^|/)packages/[^/]+/src(?:/|$)',
    message: NO_DEEP_PACKAGE_SRC_IMPORT_MESSAGE,
  },
  {
    regex: '^@115master/[^/]+/src(?:/|$)',
    message: NO_DEEP_PACKAGE_SRC_IMPORT_MESSAGE,
  },
]

export const MOVIE_CODE_ZERO_DEP_PATTERNS = [
  {
    regex: '^(?!\\.)',
    message: NO_MOVIE_CODE_RUNTIME_DEPENDENCY_MESSAGE,
  },
]

const HARDCODED_CDN_HOST_PATTERN = '(?:(?:[\\w-]+\\.)+jsdelivr\\.net|unpkg\\.com|cdnjs\\.cloudflare\\.com|\\besm\\.(?:sh|run)|bootcdn\\.net|raw\\.githubusercontent\\.com)|storage\\.googleapis\\.com\\/mediapipe-models'
const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?|vue)$/i

function normalizePath(filePath) {
  return filePath.replaceAll('\\', '/')
}

function isSharedCdnSource(filePath) {
  return /(?:^|\/)packages\/shared\/src\/cdn\//.test(normalizePath(filePath))
}

function isDynamicImportExemptSource(filePath) {
  const normalized = normalizePath(filePath)
  return CODE_FILE_RE.test(normalized) && /(?:^|\/)(?:apps\/monkey\/(?:plugins|dev)|packages\/demuxer\/bench)\//.test(normalized)
}

const VITEST_CALL = 'CallExpression:matches([callee.name=/^(it|test|describe)$/], [callee.object.name=/^(it|test|describe)$/], [callee.object.object.name=/^(it|test|describe)$/], [callee.callee.object.name=/^(it|test|describe)$/], [callee.callee.object.object.name=/^(it|test|describe)$/])'

const BASE_RESTRICTED_SYNTAX = [
  'TSEnumDeclaration[const=true]',
  'TSExportAssignment',
  {
    selector: 'ExportAllDeclaration[exported=null]',
    message: '显式列出导出成员，或使用 export * as namespace。',
  },
  {
    selector: 'JSXText[value=/^\\s*·\\s*$/]',
    message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
  },
  {
    selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(Literal[value=/^\\s*·\\s*$/], TemplateLiteral[expressions.length=0][quasis.0.value.cooked=/^\\s*·\\s*$/])',
    message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
  },
  {
    selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(LogicalExpression, ConditionalExpression) > :matches(Literal[value=/^\\s*·\\s*$/], TemplateLiteral[expressions.length=0][quasis.0.value.cooked=/^\\s*·\\s*$/])',
    message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
  },
]

const TEST_TIMING_RESTRICTED_SYNTAX = [
  {
    selector: 'NewExpression[callee.name="Promise"] CallExpression:matches([callee.name="setTimeout"], [callee.property.name="setTimeout"])[arguments.1.value>=100]',
    message: NO_TEST_LONG_SLEEP_MESSAGE,
  },
  {
    selector: `${VITEST_CALL} > ObjectExpression > Property[key.name="timeout"][value.value>5000]`,
    message: NO_TEST_INFLATED_TIMEOUT_MESSAGE,
  },
  {
    selector: `${VITEST_CALL}[arguments.2.value>5000]`,
    message: NO_TEST_INFLATED_TIMEOUT_MESSAGE,
  },
]

const MCP_TEST_RESTRICTED_SYNTAX = [
  {
    selector: 'NewExpression[callee.name="Session"][arguments.length<3]',
    message: NO_MCP_REAL_CLOCK_SESSION_MESSAGE,
  },
  {
    selector: 'NewExpression[callee.name="RequestControl"][arguments.length<2]',
    message: NO_MCP_REAL_CLOCK_CONTROL_MESSAGE,
  },
]

const CDN_HOST_RESTRICTED_SYNTAX = [
  {
    selector: `Literal:not([regex])[value=/${HARDCODED_CDN_HOST_PATTERN}/i]`,
    message: NO_HARDCODED_CDN_HOST_MESSAGE,
  },
  {
    selector: `TemplateElement[value.cooked=/${HARDCODED_CDN_HOST_PATTERN}/i]`,
    message: NO_HARDCODED_CDN_HOST_MESSAGE,
  },
]

const CDN_DYNAMIC_IMPORT_RESTRICTED_SYNTAX = [
  {
    selector: 'ImportExpression:not([source.type="Literal"]):not([source.type="TemplateLiteral"][source.quasis.0.value.cooked=/^\\.\\.?\\//])',
    message: NO_RAW_DYNAMIC_IMPORT_MESSAGE,
  },
  {
    selector: 'ImportExpression[source.type="Literal"][source.value=/^\\s*(?:https?:|\\/\\/|data:|blob:)/i]',
    message: NO_RAW_DYNAMIC_IMPORT_MESSAGE,
  },
]

export const baseConfig = antfu({
  formatters: true,
  // unicorn 与 test 常规规则已 100% 迁至 Oxlint，仓库内无 TOML 文件，关闭对应 ESLint 插件避免重复加载与扫描。
  test: false,
  toml: false,
  unicorn: false,
  vue: true,
  ignores: [
    'docs/**',
    '**/AGENTS.md',
  ],
  rules: {
    /** 禁用 alert */
    'no-alert': 'off',
    /** 禁用 console */
    'no-console': 'off',
    'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX],
    /**
     * 将非 JSDoc 注释转换为 JSDoc 注释
     * @see https://github.com/gajus/eslint-plugin-jsdoc/blob/main/docs/rules/convert-to-jsdoc-comments.md#repos-sticky-header
     */
    'jsdoc/convert-to-jsdoc-comments': ['warn', {
      /** 保留工具指令注释前缀，避免将 oxlint-disable 误转成 JSDoc */
      allowedPrefixes: ['@ts-', 'istanbul ', 'c8 ', 'v8 ', 'eslint', 'oxlint', 'prettier-'],
      /** 启用修复器 */
      enableFixer: true,
      /** 对不带换行符的非 JSDoc 注释的转换应执行什么策略。（带换行符的非 JSDoc（多行）注释将始终转换为multi样式化的 JSDoc 注释。） */
      enforceJsdocLineStyle: 'single',
      /** 指定在转换为 JSDoc 注释之前和之后应考虑哪些上下文。 */
      contextsBeforeAndAfter: [
        'VariableDeclarator',
        'TSPropertySignature',
        'PropertyDefinition',
        'VariableDeclaration',
      ],
    }],
    /** 成员排序 */
    '@typescript-eslint/member-ordering': 'error',
    /** 自定义事件名称大小写 */
    'vue/custom-event-name-casing': 'off',
  },
}).append(...OXLINT_DISABLE_CONFIGS, {
  name: '115master/test-disables',
  files: [
    '**/__tests__/**/*.?([cm])[jt]s?(x)',
    '**/*.spec.?([cm])[jt]s?(x)',
    '**/*.test.?([cm])[jt]s?(x)',
    '**/*.bench.?([cm])[jt]s?(x)',
    '**/*.benchmark.?([cm])[jt]s?(x)',
  ],
  rules: {
    'antfu/no-top-level-await': 'off',
    'node/prefer-global/process': 'off',
  },
}).append({
  name: '115master/type-exports',
  files: ['**/src/**/*.{ts,tsx}'],
  ignores: ['**/*.d.ts', '**/*.stories.{ts,tsx}', '**/*.test.{ts,tsx}', '**/*.test-d.ts', '**/__tests__/**'],
  languageOptions: {
    parserOptions: {
      projectService: true,
      tsconfigRootDir: fileURLToPath(new URL('../..', import.meta.url)),
    },
  },
  rules: {
    'ts/consistent-type-exports': 'error',
  },
}).append({
  name: '115master/test-timing-guards',
  files: ['**/*.test.{ts,tsx}', '**/__tests__/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        { name: 'node:timers/promises', message: NO_TEST_TIMERS_PROMISES_MESSAGE },
        { name: 'timers/promises', message: NO_TEST_TIMERS_PROMISES_MESSAGE },
      ],
    }],
    'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX, ...TEST_TIMING_RESTRICTED_SYNTAX],
  },
}).append({
  name: '115master/mcp-test-virtual-clock',
  files: ['packages/mcp/**/*.test.{ts,tsx}', 'packages/mcp/**/__tests__/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX, ...TEST_TIMING_RESTRICTED_SYNTAX, ...MCP_TEST_RESTRICTED_SYNTAX],
  },
}).append({
  name: '115master/cdn-guards',
  files: ['**/*.?([cm])[jt]s?(x)', '**/*.vue'],
  ignores: [
    'packages/shared/src/cdn/**',
    isSharedCdnSource,
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/tests/**',
    'docs/**',
    '**/*.md/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: 'vite-plugin-monkey',
          importNames: ['cdn'],
          message: NO_MONKEY_CDN_IMPORT_MESSAGE,
        },
      ],
    }],
    'no-restricted-syntax': [
      'error',
      ...BASE_RESTRICTED_SYNTAX,
      ...CDN_HOST_RESTRICTED_SYNTAX,
      ...CDN_DYNAMIC_IMPORT_RESTRICTED_SYNTAX,
    ],
  },
}).append({
  name: '115master/cdn-guards-dynamic-import-exempt',
  files: [
    'apps/monkey/plugins/**/*.?([cm])[jt]s?(x)',
    'apps/monkey/dev/**/*.?([cm])[jt]s?(x)',
    'packages/demuxer/bench/**/*.?([cm])[jt]s?(x)',
    isDynamicImportExemptSource,
  ],
  ignores: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/tests/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-syntax': [
      'error',
      ...BASE_RESTRICTED_SYNTAX,
      ...CDN_HOST_RESTRICTED_SYNTAX,
    ],
  },
}).append({
  name: '115master/app-import-boundaries',
  files: ['apps/**/*.?([cm])[jt]s?(x)', 'apps/**/*.vue', 'scripts/**/*.?([cm])[jt]s'],
  ignores: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: 'vite-plugin-monkey',
          importNames: ['cdn'],
          message: NO_MONKEY_CDN_IMPORT_MESSAGE,
        },
      ],
      patterns: DEEP_PACKAGE_IMPORT_PATTERNS,
    }],
  },
}).append({
  name: '115master/movie-code-zero-dependencies',
  files: ['packages/movie-code/src/**/*.?([cm])[jt]s?(x)'],
  ignores: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: MOVIE_CODE_ZERO_DEP_PATTERNS,
    }],
  },
})
