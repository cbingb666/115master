import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  checkCommands,
  checkDocs,
  checkHeadings,
  checkLinks,
  checkReadmeBoundary,
  githubSlug,
  loadRepoCatalog,
} from '../../scripts/check-docs.mjs'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

function createFixtureRepo(t) {
  const root = mkdtempSync(join(tmpdir(), '115master-check-docs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  mkdirSync(join(root, 'docs/development'), { recursive: true })
  mkdirSync(join(root, 'docs/assets'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  mkdirSync(join(root, 'apps/monkey'), { recursive: true })
  mkdirSync(join(root, 'packages/mcp'), { recursive: true })
  mkdirSync(join(root, '.github/img'), { recursive: true })

  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: 'fixture-root',
    scripts: {
      'dev': 'turbo watch dev',
      'build': 'turbo run build',
      'test': 'turbo run test',
      'check:docs': 'node scripts/check-docs.mjs',
    },
  }))
  writeFileSync(join(root, 'turbo.json'), JSON.stringify({
    tasks: {
      'build': {},
      'test': {},
      '@115master/monkey#build:cdn': {},
    },
  }))
  writeFileSync(join(root, 'apps/monkey/package.json'), JSON.stringify({
    name: '@115master/monkey',
    scripts: {
      'build': 'vite build',
      'build:cdn': 'vite build --mode cdn',
      'verify:mock': 'node dev/mock/verify.mjs',
    },
  }))
  writeFileSync(join(root, 'packages/mcp/package.json'), JSON.stringify({
    name: '@115master/mcp',
    scripts: {
      build: 'tsc',
      test: 'vitest run',
    },
  }))
  writeFileSync(join(root, 'scripts/check-docs.mjs'), 'export {}\n')
  writeFileSync(join(root, 'LICENSE'), 'MIT\n')
  writeFileSync(join(root, 'docs/assets/logo.svg'), '<svg></svg>\n')
  writeFileSync(join(root, '.github/img/sponsors.svg'), '<svg></svg>\n')
  writeFileSync(join(root, '.github/img/sponsors-mobile.svg'), '<svg></svg>\n')
  writeFileSync(join(root, '.github/img/sponsor-button.svg'), '<svg></svg>\n')
  writeFileSync(join(root, 'docs/development/local-mock.md'), '# 本地调试\n\n## 场景参数\n\n说明。\n')

  return root
}

const VALID_README = `# 115Master

适用于 115 网盘的浏览器脚本。

## 安装

打开 [115Master 发布页](https://github.com/cbingb666/115master/releases/latest) 安装脚本。

## 功能

### XPlayer 视频播放器

支持多种视频格式，详见[播放格式](#播放格式)。

## 播放格式

| 格式 | 兼容情况 |
| --- | --- |
| MP4 | 支持 |

## 赞助

<!-- afdian-sponsors:start -->
<p align="center">
  <a href="https://afdian.com/a/115Master?tab=sponsor" title="查看完整赞助名单">
    <picture>
      <source media="(max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg" />
      <img src="./.github/img/sponsors.svg" alt="赞助墙" />
    </picture>
  </a>
</p>
<p align="center">
  <a href="https://afdian.com/a/115Master"><img src="./.github/img/sponsor-button.svg" alt="成为赞助者" /></a>
</p>
<!-- afdian-sponsors:end -->

## 许可证

[MIT](LICENSE)

---

需要搭建开发环境或参与贡献，请阅读[开发者与贡献者指南](docs/development.md)。
`

const VALID_DEV_DOC = `# 开发与贡献指南

返回[用户手册](../README.md)。

## 快速开始

\`\`\`bash
pnpm install
pnpm dev
pnpm build
pnpm check:docs
pnpm --filter @115master/monkey build:cdn
pnpm exec turbo run build --filter=@115master/mcp
node scripts/check-docs.mjs
\`\`\`

详细调试参数见[本地调试场景参数](development/local-mock.md#场景参数)。
`

test('当前仓库真实 README.md 与 docs/development.md 校验全部通过', () => {
  assert.deepEqual(checkDocs({ rootDir: repoRoot }), [])
})

test('合法的最小终端用户 README 与开发文档全部通过，且赞助墙同步块不被误报', (t) => {
  const root = createFixtureRepo(t)
  writeFileSync(join(root, 'README.md'), VALID_README)
  writeFileSync(join(root, 'docs/development.md'), VALID_DEV_DOC)

  assert.deepEqual(checkDocs({ rootDir: root }), [])
})

test('标题校验拦截缺失 H1、多余 H1、标题跳级及标题内装饰 HTML', () => {
  const missingH1 = checkHeadings('## 安装\n\n内容\n', 'README.md')
  assert.ok(missingH1.some(err => err.includes('README.md:1') && err.includes('缺少一级标题')))
  assert.ok(missingH1.some(err => err.includes('README.md:1') && err.includes('不能跳过 H1')))

  const duplicateH1 = checkHeadings('# 主标题\n\n# 第二个主标题\n', 'README.md')
  assert.ok(duplicateH1.some(err => err.includes('README.md:3') && err.includes('多余的一级标题')))

  const skippedLevel = checkHeadings('# 主标题\n\n### 直接三级\n', 'README.md')
  assert.ok(skippedLevel.some(err => err.includes('README.md:3') && err.includes('从 H1 跳至 H3')))

  const decorativeHeading = checkHeadings('# 主标题\n\n## <img src="x.svg" alt="" /> 安装\n', 'README.md')
  assert.ok(decorativeHeading.some(err => err.includes('README.md:3') && err.includes('装饰图片')))
})

test('README 边界校验拦截内部章节、开发命令、内部路径与调试细节，并指向 docs/development.md', (t) => {
  const root = createFixtureRepo(t)
  writeFileSync(join(root, 'docs/development.md'), VALID_DEV_DOC)

  const dirtyReadme = `# 115Master

## 本地调试 MASTER 页面

运行 \`pnpm dev:mock\` 或 \`pnpm --filter @115master/monkey verify:mock\` 启动本地页。
支持 \`?scenario=slow\` 与 \`CHROME_PATH\`，素材脚本位于 [生成脚本](apps/monkey/src/generate.mjs)。
也包含 \`node scripts/check-docs.mjs\`、\`packages/mcp/README.md\` 和 \`.github/workflows/blocking-ci.yml\`。

## 贡献

详见 [贡献指南](CONTRIBUTING.md)。

## 本地开发与调试

运行 \`pnpm build\`。
`
  const errors = checkReadmeBoundary(dirtyReadme, { fileLabel: 'README.md', rootDir: root })

  assert.ok(errors.some(err => err.includes('README.md:3') && err.includes('本地调试 MASTER 页面') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:9') && err.includes('贡献') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:13') && err.includes('本地开发与调试') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:5') && err.includes('pnpm dev:mock') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:6') && err.includes('?scenario=slow') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:6') && err.includes('apps/monkey/src/generate.mjs') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:7') && err.includes('packages/mcp/README.md') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:7') && err.includes('.github/workflows/blocking-ci.yml') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('README.md:11') && err.includes('CONTRIBUTING.md') && err.includes('docs/development.md')))
  assert.ok(errors.some(err => err.includes('缺少指向 docs/development.md 的有效链接')))
})

test('README 指向 docs/development.md 的链接不在底部时报错', (t) => {
  const root = createFixtureRepo(t)
  writeFileSync(join(root, 'docs/development.md'), VALID_DEV_DOC)

  const topLinkReadme = `# 115Master

先看[开发者文档](docs/development.md)。

## 安装

步骤 1

步骤 2

步骤 3

步骤 4

步骤 5

步骤 6

步骤 7

步骤 8

步骤 9
`
  const errors = checkReadmeBoundary(topLinkReadme, { fileLabel: 'README.md', rootDir: root })
  assert.ok(errors.some(err => err.includes('README.md:3') && err.includes('应位于 README.md 底部')))
})

test('链接校验拦截不存在的相对路径、失效锚点、非法外链、残缺语法与无意义链接文案', (t) => {
  const root = createFixtureRepo(t)
  const doc = `# 测试文档

## 有效章节

- 缺失文件：[说明文档](docs/not-exists.md)
- 失效页内锚点：[跳转](#不存在的锚点)
- 失效跨文件锚点：[本地调试](docs/development/local-mock.md#不存在)
- 本地地址外链：[本地页面](http://localhost:3000/demo)
- 占位外链：[示例页面](https://example.com/demo)
- 模板外链：[变量链接](https://115.com/video/?pick_code=\${pick_code})
- 非法协议：[本地协议](file:///tmp/demo.txt)
- 无意义中文文案：[点击这里](https://github.com/cbingb666/115master)
- 无意义英文文案：[click here](https://github.com/cbingb666/115master)
- 残缺空格语法：[安装说明] (https://github.com/cbingb666/115master)
- 未闭合链接：[发行版](https://github.com/cbingb666/115master/releases
`
  const errors = checkLinks(doc, { fileLabel: 'README.md', baseDir: root, rootDir: root })

  assert.ok(errors.some(err => err.includes('README.md:5') && err.includes('docs/not-exists.md') && err.includes('不存在')))
  assert.ok(errors.some(err => err.includes('README.md:6') && err.includes('#不存在的锚点')))
  assert.ok(errors.some(err => err.includes('README.md:7') && err.includes('#不存在')))
  assert.ok(errors.some(err => err.includes('README.md:8') && err.includes('localhost')))
  assert.ok(errors.some(err => err.includes('README.md:9') && err.includes('example.com')))
  assert.ok(errors.some(err => err.includes('README.md:10') && err.includes('占位符')))
  assert.ok(errors.some(err => err.includes('README.md:11') && err.includes('file:')))
  assert.ok(errors.some(err => err.includes('README.md:12') && err.includes('点击这里')))
  assert.ok(errors.some(err => err.includes('README.md:13') && err.includes('click here')))
  assert.ok(errors.some(err => err.includes('README.md:14') && err.includes('残缺链接语法')))
  assert.ok(errors.some(err => err.includes('README.md:15') && err.includes('未闭合')))
})

test('命令校验拦截不存在的根脚本、子包脚本、包名、Turbo 任务与仓库脚本路径', (t) => {
  const root = createFixtureRepo(t)
  const catalog = loadRepoCatalog(root)
  const doc = `# 开发指南

\`\`\`bash
pnpm nonexistent-script
pnpm --filter @115master/monkey bad-script
pnpm --filter @115master/unknown-pkg build
pnpm exec turbo run missing-task
npm run ghost-script
node scripts/does-not-exist.mjs
\`\`\`

也可以在行内运行 \`pnpm typo-cmd\` 或 \`bash scripts/missing.sh\`。
`
  const errors = checkCommands(doc, { catalog, rootDir: root, fileLabel: 'docs/development.md' })

  assert.ok(errors.some(err => err.includes('docs/development.md:4') && err.includes('nonexistent-script')))
  assert.ok(errors.some(err => err.includes('docs/development.md:5') && err.includes('bad-script')))
  assert.ok(errors.some(err => err.includes('docs/development.md:6') && err.includes('@115master/unknown-pkg')))
  assert.ok(errors.some(err => err.includes('docs/development.md:7') && err.includes('missing-task')))
  assert.ok(errors.some(err => err.includes('docs/development.md:8') && err.includes('ghost-script')))
  assert.ok(errors.some(err => err.includes('docs/development.md:9') && err.includes('scripts/does-not-exist.mjs')))
  assert.ok(errors.some(err => err.includes('docs/development.md:12') && err.includes('typo-cmd')))
  assert.ok(errors.some(err => err.includes('docs/development.md:12') && err.includes('scripts/missing.sh')))
})

test('githubSlug 与 GitHub 标题锚点规则一致', () => {
  assert.equal(githubSlug('安装'), '安装')
  assert.equal(githubSlug('XPlayer 播放格式'), 'xplayer-播放格式')
  assert.equal(githubSlug('提交 Pull Request'), '提交-pull-request')
  assert.equal(githubSlug('应用（`apps/`）'), '应用apps')
})
