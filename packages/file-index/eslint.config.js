import { baseConfig } from '@115master/eslint-config'

const ZERO_DEP_BOUNDARY_MESSAGE = '@115master/file-index 源码禁止引入外部或内部运行时依赖（含 Vue、DOM、115、媒体业务包与原生 SQLite 驱动），仅允许相对路径导入包内模块。'
const HEADLESS_GLOBAL_MESSAGE = '@115master/file-index 必须保持纯 JS 运行时无关，禁止直接访问 window、document、WebStorage 或 GM_* 全局变量。'
const CORE_NO_IDB_GLOBAL_MESSAGE = '@115master/file-index 核心模块禁止访问 indexedDB 全局变量，仅 ./idb 适配器可使用。'

export default baseConfig.append({
  name: '115master/file-index-zero-dependencies',
  files: ['src/**/*.?([cm])[jt]s?(x)'],
  ignores: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [
        {
          regex: '^(?!\\.)',
          message: ZERO_DEP_BOUNDARY_MESSAGE,
        },
      ],
    }],
    'no-restricted-globals': [
      'error',
      { name: 'window', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'document', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'localStorage', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'sessionStorage', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_xmlhttpRequest', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_getValue', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_setValue', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_info', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'unsafeWindow', message: HEADLESS_GLOBAL_MESSAGE },
    ],
  },
}).append({
  name: '115master/file-index-core-no-idb',
  files: ['src/**/*.?([cm])[jt]s?(x)'],
  ignores: [
    'src/idbStore.ts',
    '**/*.test.*',
    '**/*.spec.*',
    '**/__tests__/**',
    '**/*.d.?([cm])ts',
  ],
  rules: {
    'no-restricted-globals': [
      'error',
      { name: 'window', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'document', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'localStorage', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'sessionStorage', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_xmlhttpRequest', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_getValue', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_setValue', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'GM_info', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'unsafeWindow', message: HEADLESS_GLOBAL_MESSAGE },
      { name: 'indexedDB', message: CORE_NO_IDB_GLOBAL_MESSAGE },
    ],
  },
})
