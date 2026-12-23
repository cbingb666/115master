import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  checkPrBody,
  checkPrTitle,
  isBotUser,
  parsePullRequestEvent,
  validatePullRequest,
} from './check-pr-format.mjs'

const scriptPath = fileURLToPath(new URL('./check-pr-format.mjs', import.meta.url))
const templatePath = fileURLToPath(new URL('../pull_request_template.md', import.meta.url))

const VALID_BODY = `## Why

统一 PR 标题与正文格式，避免外部贡献者提交不合规的描述。

## What changed

- 新增 PR 标题与正文校验脚本及 CI 工作流。

## Scope

- 覆盖 PR 标题和正文结构。
- 不检查正文的语义质量。

## Tradeoffs

- 复用仓库现有 Markdown 解析器，不新增依赖。

## Blast Radius

只影响 PR 的 CI 检查，不改变运行时代码。

## Verification

- 运行 \`node --test .github/scripts/check-pr-format.test.mjs\`，全部通过。
`

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_EVENT_PATH: '',
      ...env,
    },
  })
}

function writeFixture(t, name, content) {
  const dir = mkdtempSync(join(tmpdir(), '115master-pr-format-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const filePath = join(dir, name)
  writeFileSync(filePath, typeof content === 'string' ? content : JSON.stringify(content))
  return filePath
}

test('合规标题与正文通过，Tradeoffs 可省略，scope 可省略', () => {
  assert.deepEqual(checkPrTitle('chore(pr): 校验 PR 标题与正文格式'), [])
  assert.deepEqual(checkPrTitle('docs: 更新贡献指南'), [])
  assert.deepEqual(checkPrBody(VALID_BODY), [])

  const withoutTradeoffs = VALID_BODY.replace(/## Tradeoffs\n\n[\s\S]*?(?=## Blast Radius)/, '')
  assert.deepEqual(checkPrBody(withoutTradeoffs), [])

  const orderedVerification = VALID_BODY.replace('- 运行 `node --test .github/scripts/check-pr-format.test.mjs`，全部通过。', '1. 运行 `pnpm test:scripts`，全部通过。\n2. 运行 `pnpm check:docs`，通过。')
  assert.deepEqual(checkPrBody(orderedVerification), [])

  const result = validatePullRequest({
    title: 'chore(pr): 校验 PR 标题与正文格式',
    body: VALID_BODY,
    draft: false,
    user: { login: 'octocat', type: 'User' },
  })
  assert.equal(result.skipped, false)
  assert.deepEqual(result.errors, [])
})

test('标题必须符合 Conventional Commits 格式、使用允许类型且不带句号', () => {
  for (const title of ['更新 PR 校验', 'chore(pr):', 'chore(pr):   ']) {
    const errors = checkPrTitle(title)
    assert.ok(errors.length > 0, `应拒绝标题：${title}`)
    assert.match(errors.join('\n'), /Conventional Commits/)
    assert.match(errors.join('\n'), /CONTRIBUTING\.md/)
  }

  for (const title of ['feature(pr): 校验 PR 格式', 'update(pr): 校验 PR 格式']) {
    const errors = checkPrTitle(title)
    assert.match(errors.join('\n'), /类型「(?:feature|update)」不受支持/)
    assert.match(errors.join('\n'), /CONTRIBUTING\.md/)
  }

  for (const title of ['chore(pr): 校验 PR 格式.', 'chore(pr): 校验 PR 格式。']) {
    const errors = checkPrTitle(title)
    assert.match(errors.join('\n'), /末尾不加句号/)
    assert.match(errors.join('\n'), /CONTRIBUTING\.md/)
  }

  const tooLong = checkPrTitle(`chore(pr): ${'长'.repeat(73)}`)
  assert.match(tooLong.join('\n'), /过长/)
})

test('正文缺少必填章节、章节为空或使用加粗段落冒充标题会被拒绝', () => {
  const missingScope = VALID_BODY.replace(/## Scope\n\n[\s\S]*?(?=## Tradeoffs)/, '')
  assert.match(checkPrBody(missingScope).join('\n'), /缺少必填章节「## Scope」/)

  const missingVerification = VALID_BODY.replace(/## Verification\n\n[\s\S]*$/, '')
  assert.match(checkPrBody(missingVerification).join('\n'), /缺少必填章节「## Verification」/)

  const emptyWhy = VALID_BODY.replace('统一 PR 标题与正文格式，避免外部贡献者提交不合规的描述。', '<!-- 待填写 -->')
  const emptyErrors = checkPrBody(emptyWhy)
  assert.match(emptyErrors.join('\n'), /「## Why」章节为空/)
  assert.match(emptyErrors.join('\n'), /CONTRIBUTING\.md/)

  const emptyTradeoffs = VALID_BODY.replace('- 复用仓库现有 Markdown 解析器，不新增依赖。', '<!-- 待填写 -->')
  assert.match(checkPrBody(emptyTradeoffs).join('\n'), /「## Tradeoffs」章节为空/)

  const boldWhy = VALID_BODY.replace('## Why', '**Why**')
  const boldErrors = checkPrBody(boldWhy).join('\n')
  assert.match(boldErrors, /加粗段落/)
  assert.match(boldErrors, /## Why/)
  assert.match(boldErrors, /缺少必填章节「## Why」/)

  const wrongLevel = VALID_BODY.replace('## Scope', '### Scope')
  assert.match(checkPrBody(wrongLevel).join('\n'), /须使用二级标题「## Scope」/)
})

test('正文二级标题顺序错误、Tradeoffs 位置错误或出现规范外标题会被拒绝', () => {
  const wrongOrder = VALID_BODY.replace(
    `## What changed

- 新增 PR 标题与正文校验脚本及 CI 工作流。

## Scope

- 覆盖 PR 标题和正文结构。
- 不检查正文的语义质量。`,
    `## Scope

- 覆盖 PR 标题和正文结构。
- 不检查正文的语义质量。

## What changed

- 新增 PR 标题与正文校验脚本及 CI 工作流。`,
  )
  assert.match(checkPrBody(wrongOrder).join('\n'), /顺序错误/)

  const misplacedTradeoffs = VALID_BODY
    .replace(/## Tradeoffs\n\n[\s\S]*?(?=## Blast Radius)/, '')
    .replace(/## Verification/, '## Tradeoffs\n\n- 取舍。\n\n## Verification')
  const misplacedErrors = checkPrBody(misplacedTradeoffs).join('\n')
  assert.match(misplacedErrors, /顺序错误/)
  assert.match(misplacedErrors, /Tradeoffs/)

  const extraHeading = `${VALID_BODY}\n## 速览\n\n- 额外章节。\n`
  assert.match(checkPrBody(extraHeading).join('\n'), /规范之外的二级标题「速览」/)
})

test('Verification 要求 1 到 3 条非空列表项', () => {
  const noList = VALID_BODY.replace('- 运行 `node --test .github/scripts/check-pr-format.test.mjs`，全部通过。', '已验证。')
  assert.match(checkPrBody(noList).join('\n'), /须包含 1–3 条非空列表项/)

  const tooMany = VALID_BODY.replace('- 运行 `node --test .github/scripts/check-pr-format.test.mjs`，全部通过。', '- 第一条。\n- 第二条。\n- 第三条。\n- 第四条。')
  assert.match(checkPrBody(tooMany).join('\n'), /当前有 4 条/)

  const emptyItem = VALID_BODY.replace('- 运行 `node --test .github/scripts/check-pr-format.test.mjs`，全部通过。', '- \n- 运行 `pnpm test:scripts`，全部通过。')
  assert.match(checkPrBody(emptyItem).join('\n'), /第 1 条列表项为空/)
})

test('草稿 PR 与机器人 PR 跳过校验，普通用户 PR 仍被校验', () => {
  assert.equal(validatePullRequest({ title: 'bad', body: '', draft: true }).skipped, true)
  assert.match(validatePullRequest({ title: 'bad', body: '', draft: true }).reason, /草稿/)

  for (const user of [
    { login: 'dependabot[bot]', type: 'Bot' },
    { login: 'renovate[bot]', type: 'Bot' },
    { login: 'github-actions[bot]', type: 'Bot' },
    { login: 'some-tool[bot]', type: 'User' },
    'renovate',
  ]) {
    assert.equal(isBotUser(user), true, `应识别机器人：${JSON.stringify(user)}`)
    const result = validatePullRequest({ title: 'bad', body: '', draft: false, user })
    assert.equal(result.skipped, true)
    assert.match(result.reason, /机器人/)
  }

  assert.equal(isBotUser({ login: 'octocat', type: 'User' }), false)
  const humanResult = validatePullRequest({ title: 'bad', body: '', draft: false, user: { login: 'octocat', type: 'User' } })
  assert.equal(humanResult.skipped, false)
  assert.ok(humanResult.errors.length > 0)
})

test('事件解析兼容标准 GitHub pull_request 负载', () => {
  const pullRequest = parsePullRequestEvent({
    action: 'opened',
    pull_request: {
      title: 'chore(pr): 校验 PR 标题与正文格式',
      body: VALID_BODY,
      draft: false,
      user: { login: 'octocat', type: 'User' },
    },
  })
  assert.equal(pullRequest.title, 'chore(pr): 校验 PR 标题与正文格式')
  assert.equal(pullRequest.body, VALID_BODY)
  assert.equal(pullRequest.draft, false)
  assert.equal(pullRequest.user.login, 'octocat')
})

test('PR 模板只声明 pstack 六节二级标题', () => {
  const template = readFileSync(templatePath, 'utf8')
  const headings = [...template.matchAll(/^## (.+)$/gm)].map(match => match[1].trim())
  assert.deepEqual(headings, ['Why', 'What changed', 'Scope', 'Tradeoffs', 'Blast Radius', 'Verification'])
})

test('CLI 从事件 JSON 或命令行参数读取标题与正文', (t) => {
  const validEvent = writeFixture(t, 'event.json', {
    pull_request: {
      title: 'chore(pr): 校验 PR 标题与正文格式',
      body: VALID_BODY,
      draft: false,
      user: { login: 'octocat', type: 'User' },
    },
  })
  const valid = runCli(['--event', validEvent])
  assert.equal(valid.status, 0, valid.stderr)
  assert.match(valid.stdout, /校验通过/)

  const defaultEnv = runCli([], { GITHUB_EVENT_PATH: validEvent })
  assert.equal(defaultEnv.status, 0, defaultEnv.stderr)
  assert.match(defaultEnv.stdout, /校验通过/)

  const invalidEvent = writeFixture(t, 'invalid-event.json', {
    pull_request: {
      title: 'feature(pr): 格式错误.',
      body: '## Why\n\n内容。',
      draft: false,
      user: { login: 'octocat', type: 'User' },
    },
  })
  const invalid = runCli([invalidEvent])
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /格式校验失败/)
  assert.match(invalid.stderr, /CONTRIBUTING\.md/)

  const draftEvent = writeFixture(t, 'draft-event.json', {
    pull_request: {
      title: 'bad',
      body: '',
      draft: true,
      user: { login: 'octocat', type: 'User' },
    },
  })
  const draft = runCli(['--event', draftEvent])
  assert.equal(draft.status, 0, draft.stderr)
  assert.match(draft.stdout, /草稿 PR/)

  const botEvent = writeFixture(t, 'bot-event.json', {
    pull_request: {
      title: 'bad',
      body: '',
      draft: false,
      user: { login: 'dependabot[bot]', type: 'Bot' },
    },
  })
  const bot = runCli(['--event', botEvent])
  assert.equal(bot.status, 0, bot.stderr)
  assert.match(bot.stdout, /机器人 PR/)

  const bodyFile = writeFixture(t, 'body.md', VALID_BODY)
  const args = runCli(['--title', 'chore(pr): 校验 PR 标题与正文格式', '--body-file', bodyFile])
  assert.equal(args.status, 0, args.stderr)
  assert.match(args.stdout, /校验通过/)
})
