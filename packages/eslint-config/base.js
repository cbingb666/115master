import { fileURLToPath } from 'node:url'
import { antfu } from '@antfu/eslint-config'

const NO_MIDDOT_JSX_SEPARATOR_MESSAGE = '禁止在 JSX 中使用独立的 · 分隔符节点，改用间距、排版层级或对齐区分信息。'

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
    'no-restricted-syntax': ['error', 'TSEnumDeclaration[const=true]', 'TSExportAssignment', {
      selector: 'ExportAllDeclaration[exported=null]',
      message: '显式列出导出成员，或使用 export * as namespace。',
    }, {
      selector: 'JSXText[value=/^\\s*·\\s*$/]',
      message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
    }, {
      selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(Literal[value=/^\\s*·\\s*$/], TemplateLiteral[expressions.length=0][quasis.0.value.cooked=/^\\s*·\\s*$/])',
      message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
    }, {
      selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(LogicalExpression, ConditionalExpression) > :matches(Literal[value=/^\\s*·\\s*$/], TemplateLiteral[expressions.length=0][quasis.0.value.cooked=/^\\s*·\\s*$/])',
      message: NO_MIDDOT_JSX_SEPARATOR_MESSAGE,
    }],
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
})
