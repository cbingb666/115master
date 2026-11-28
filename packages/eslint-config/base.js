import { fileURLToPath } from 'node:url'
import { antfu } from '@antfu/eslint-config'

const NO_MIDDOT_JSX_SEPARATOR_MESSAGE = '禁止在 JSX 中使用独立的 · 分隔符节点，改用间距、排版层级或对齐区分信息。'
const NO_TEST_TIMERS_PROMISES_MESSAGE = '单元测试禁止导入 node:timers/promises 进行真实等待，请使用 vi.useFakeTimers()、虚拟时钟或事件/条件等待；确需真实跨进程或子进程等待时请按行使用 eslint-disable-next-line 并说明原因。'
const NO_TEST_LONG_SLEEP_MESSAGE = '单元测试禁止使用 >= 100ms 的真实 setTimeout 睡眠，请改用 vi.useFakeTimers()、虚拟时钟或 vi.waitFor / 确定性事件等待；确需真实等待请按行使用 eslint-disable-next-line 并说明原因。'
const NO_TEST_INFLATED_TIMEOUT_MESSAGE = '禁止通过调大单测 timeout（> 5000ms）掩盖真实时钟等待或慢测试，请改用虚拟时钟、vi.useFakeTimers() 或拆分用例；真实子进程等集成测试请按行使用 eslint-disable-next-line 并说明原因。'
const NO_MCP_REAL_CLOCK_SESSION_MESSAGE = 'packages/mcp 测试请使用 createTestSession(...)（来自 src/testing/clock.ts）注入虚拟时钟，避免触发 RequestControl 真实节流等待；确需真实时钟请按行使用 eslint-disable-next-line 并说明原因。'
const NO_MCP_REAL_CLOCK_CONTROL_MESSAGE = 'packages/mcp 测试请使用 createTestControl(...)（来自 src/testing/clock.ts）或显式传入虚拟 clock，避免触发真实节流等待；确需真实时钟请按行使用 eslint-disable-next-line 并说明原因。'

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

export const baseConfig = antfu({
  formatters: true,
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
    /** 使用数字属性而不是数字方法 */
    'unicorn/prefer-number-properties': 'off',
    /**
     * 将非 JSDoc 注释转换为 JSDoc 注释
     * @see https://github.com/gajus/eslint-plugin-jsdoc/blob/main/docs/rules/convert-to-jsdoc-comments.md#repos-sticky-header
     */
    'jsdoc/convert-to-jsdoc-comments': ['warn', {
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
    /** 显式成员可访问性 */
    'ts/explicit-member-accessibility': ['error', {
      /** 不强制使用 public 修饰符 */
      accessibility: 'no-public',
    }],
    /** 成员排序 */
    '@typescript-eslint/member-ordering': 'error',
    /** 自定义事件名称大小写 */
    'vue/custom-event-name-casing': 'off',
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
})
