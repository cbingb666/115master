import { readFileSync } from 'node:fs'
import process from 'node:process'
import { fromMarkdown, toString } from '../../scripts/markdown-ast.mjs'

const SECTION_NAMES = ['Why', 'What changed', 'Scope', 'Tradeoffs', 'Blast Radius', 'Verification']
const REQUIRED_SECTION_NAMES = SECTION_NAMES.filter(name => name !== 'Tradeoffs')
const SECTION_NAME_SET = new Set(SECTION_NAMES)
const CONVENTIONAL_TYPES = new Set([
  'feat',
  'fix',
  'docs',
  'refactor',
  'test',
  'chore',
  'perf',
  'build',
  'ci',
  'style',
  'revert',
])
const TITLE_HINT = '请使用 Conventional Commits 格式 type(scope): subject（scope 可选），并参考 CONTRIBUTING.md「提交 Pull Request」。'
const BODY_HINT = '请按 CONTRIBUTING.md「提交 Pull Request」中的 PR 正文格式填写。'
const SECTION_ORDER_TEXT = SECTION_NAMES.join(' → ')
const BOT_LOGIN_RE = /^(?:dependabot(?:-preview)?|renovate(?:-bot)?|github-actions|mergify|snyk-bot)(?:\[bot\])?$/i
const BOLD_SECTION_RE = new RegExp(`^(${SECTION_NAMES.map(escapeRegExp).join('|')})\\s*[:：]?$`, 'i')
const USAGE = '用法：node .github/scripts/check-pr-format.mjs --event <事件 JSON> 或 --title <标题> --body-file <正文文件>'

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function visibleText(node) {
  return toString(node, { includeHtml: false, includeImageAlt: false }).trim()
}

function canonicalSectionName(name) {
  return SECTION_NAMES.find(section => section.toLowerCase() === name.toLowerCase()) ?? name
}

export function checkPrTitle(title) {
  const value = String(title ?? '').trim()
  if (!value)
    return [`PR 标题为空。${TITLE_HINT}`]

  const errors = []
  const match = value.match(/^([a-z]+)(?:\([^()\s]+\))?: (.*)$/i)
  if (!match) {
    errors.push(`PR 标题「${value}」不符合 Conventional Commits 格式 type(scope): subject（scope 可选）。${TITLE_HINT}`)
    return errors
  }

  const [, type, rawSubject] = match
  if (!CONVENTIONAL_TYPES.has(type)) {
    errors.push(`PR 标题类型「${type}」不受支持，请使用 ${[...CONVENTIONAL_TYPES].join('、')}。${TITLE_HINT}`)
  }

  const subject = rawSubject.trim()
  if (!subject) {
    errors.push(`PR 标题 subject 不能为空。${TITLE_HINT}`)
    return errors
  }
  if (/[.。．]$/.test(subject))
    errors.push(`PR 标题 subject「${subject}」末尾不加句号。${TITLE_HINT}`)
  if (subject.length > 72)
    errors.push(`PR 标题 subject 过长（${subject.length} 个字符，最多 72 个），请保持简短。${TITLE_HINT}`)
  return errors
}

function findBoldPseudoHeadings(blocks) {
  const errors = []
  for (const block of blocks) {
    if (block.type !== 'paragraph')
      continue
    for (const child of block.children ?? []) {
      if (child.type !== 'strong')
        continue
      const label = visibleText(child)
      const match = label.match(BOLD_SECTION_RE)
      if (!match)
        continue
      const canonical = canonicalSectionName(match[1])
      const line = block.position?.start?.line ?? 1
      errors.push(`第 ${line} 行用加粗段落「${label}」冒充章节标题，请改用二级标题「## ${canonical}」。${BODY_HINT}`)
      break
    }
  }
  return errors
}

function checkVerification(content, heading, errors) {
  const listBlocks = content.filter(node => node.type === 'list')
  if (listBlocks.length === 0) {
    errors.push(`第 ${heading.line} 行的「## Verification」须包含 1–3 条非空列表项。${BODY_HINT}`)
    return
  }

  const items = listBlocks.flatMap(list => list.children ?? [])
  if (items.length < 1 || items.length > 3)
    errors.push(`「## Verification」须为 1–3 条列表项，当前有 ${items.length} 条。${BODY_HINT}`)

  for (const [index, item] of items.entries()) {
    if (visibleText(item))
      continue
    const line = item.position?.start?.line ?? heading.line
    errors.push(`第 ${line} 行的「## Verification」第 ${index + 1} 条列表项为空。${BODY_HINT}`)
  }
}

export function checkPrBody(body) {
  const blocks = fromMarkdown(String(body ?? '')).children
  const errors = [...findBoldPseudoHeadings(blocks)]
  const headings = []

  for (const [index, block] of blocks.entries()) {
    if (block.type !== 'heading')
      continue
    const text = visibleText(block).replace(/\s+/g, ' ').trim()
    const line = block.position?.start?.line ?? 1
    if (block.depth === 2) {
      headings.push({ name: text, index, line })
      continue
    }
    if (SECTION_NAMES.some(name => name.toLowerCase() === text.toLowerCase())) {
      const canonical = canonicalSectionName(text)
      errors.push(`第 ${line} 行的「${text}」须使用二级标题「## ${canonical}」，不能用 H${block.depth}。${BODY_HINT}`)
    }
  }

  const seenLines = new Map()
  for (const heading of headings) {
    if (!SECTION_NAME_SET.has(heading.name)) {
      errors.push(`第 ${heading.line} 行出现规范之外的二级标题「${heading.name}」，PR 正文只使用 ${SECTION_NAMES.join('、')}。${BODY_HINT}`)
      continue
    }
    if (seenLines.has(heading.name)) {
      errors.push(`「## ${heading.name}」在第 ${seenLines.get(heading.name)} 行和第 ${heading.line} 行重复出现。${BODY_HINT}`)
      continue
    }
    seenLines.set(heading.name, heading.line)
  }

  const knownHeadings = headings.filter(heading => SECTION_NAME_SET.has(heading.name))
  const presentNames = new Set(knownHeadings.map(heading => heading.name))
  for (const name of REQUIRED_SECTION_NAMES) {
    if (!presentNames.has(name))
      errors.push(`PR 正文缺少必填章节「## ${name}」。${BODY_HINT}`)
  }

  const uniqueInOrder = []
  for (const heading of knownHeadings) {
    if (!uniqueInOrder.includes(heading.name))
      uniqueInOrder.push(heading.name)
  }
  const expectedOrder = SECTION_NAMES.filter(name => presentNames.has(name))
  if (uniqueInOrder.join('\n') !== expectedOrder.join('\n')) {
    errors.push(`PR 正文二级标题顺序错误：当前顺序为 ${uniqueInOrder.join(' → ')}，应为 ${expectedOrder.join(' → ')}（完整顺序 ${SECTION_ORDER_TEXT}，Tradeoffs 可选）。${BODY_HINT}`)
  }

  for (const heading of knownHeadings) {
    const nextHeading = headings.find(other => other.index > heading.index)
    const content = blocks.slice(heading.index + 1, nextHeading ? nextHeading.index : blocks.length)
    const hasContent = content.some(node => node.type !== 'heading' && visibleText(node))
    if (!hasContent) {
      errors.push(`第 ${heading.line} 行的「## ${heading.name}」章节为空，请填写内容。${BODY_HINT}`)
      continue
    }
    if (heading.name === 'Verification')
      checkVerification(content, heading, errors)
  }

  return errors
}

export function isBotUser(user) {
  if (!user)
    return false
  if (typeof user === 'string') {
    const login = user.trim()
    return login.toLowerCase().endsWith('[bot]') || BOT_LOGIN_RE.test(login)
  }
  if (String(user.type ?? '').toLowerCase() === 'bot')
    return true
  const login = String(user.login ?? '').trim()
  return login.toLowerCase().endsWith('[bot]') || BOT_LOGIN_RE.test(login)
}

export function shouldSkipPullRequest(pullRequest) {
  if (!pullRequest)
    return null
  if (pullRequest.draft === true)
    return '草稿 PR'
  if (isBotUser(pullRequest.user))
    return '机器人 PR'
  return null
}

export function validatePullRequest(pullRequest) {
  const reason = shouldSkipPullRequest(pullRequest)
  if (reason)
    return { skipped: true, reason, errors: [] }
  return {
    skipped: false,
    reason: null,
    errors: [...checkPrTitle(pullRequest?.title), ...checkPrBody(pullRequest?.body)],
  }
}

export function parsePullRequestEvent(event) {
  if (!event || typeof event !== 'object')
    return null
  const pullRequest = event.pull_request ?? event
  if (!pullRequest || typeof pullRequest !== 'object')
    return null
  return {
    title: pullRequest.title ?? '',
    body: pullRequest.body ?? '',
    draft: pullRequest.draft === true,
    user: pullRequest.user ?? null,
  }
}

function parseCliArgs(argv) {
  const options = {
    eventPath: null,
    title: null,
    body: null,
    bodyFile: null,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (arg === '--event') {
      options.eventPath = argv[++i] ?? null
      continue
    }
    if (arg.startsWith('--event=')) {
      options.eventPath = arg.slice('--event='.length)
      continue
    }
    if (arg === '--title') {
      options.title = argv[++i] ?? null
      continue
    }
    if (arg.startsWith('--title=')) {
      options.title = arg.slice('--title='.length)
      continue
    }
    if (arg === '--body') {
      options.body = argv[++i] ?? null
      continue
    }
    if (arg.startsWith('--body=')) {
      options.body = arg.slice('--body='.length)
      continue
    }
    if (arg === '--body-file') {
      options.bodyFile = argv[++i] ?? null
      continue
    }
    if (arg.startsWith('--body-file=')) {
      options.bodyFile = arg.slice('--body-file='.length)
      continue
    }
    if (!arg.startsWith('-') && !options.eventPath) {
      options.eventPath = arg
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }

  return options
}

function loadPullRequestFromOptions(options) {
  if (options.eventPath) {
    const event = JSON.parse(readFileSync(options.eventPath, 'utf8'))
    const pullRequest = parsePullRequestEvent(event)
    if (!pullRequest)
      throw new Error(`事件文件 ${options.eventPath} 中没有 PR 数据。`)
    return pullRequest
  }

  if (options.title !== null || options.body !== null || options.bodyFile !== null) {
    let body = options.body ?? ''
    if (options.bodyFile !== null)
      body = readFileSync(options.bodyFile, 'utf8')
    return {
      title: options.title ?? '',
      body,
      draft: false,
      user: null,
    }
  }

  const eventPath = process.env.GITHUB_EVENT_PATH
  if (!eventPath)
    throw new Error(USAGE)
  const event = JSON.parse(readFileSync(eventPath, 'utf8'))
  const pullRequest = parsePullRequestEvent(event)
  if (!pullRequest)
    throw new Error(`事件文件 ${eventPath} 中没有 PR 数据。`)
  return pullRequest
}

if (import.meta.main) {
  try {
    const options = parseCliArgs(process.argv.slice(2))
    if (options.help) {
      console.log(USAGE)
    }
    else {
      const pullRequest = loadPullRequestFromOptions(options)
      const result = validatePullRequest(pullRequest)
      if (result.skipped) {
        console.log(`${result.reason}，跳过 PR 标题与正文格式校验。`)
      }
      else if (result.errors.length > 0) {
        console.error(`PR 标题与正文格式校验失败（共 ${result.errors.length} 处）：`)
        for (const error of result.errors)
          console.error(`- ${error}`)
        process.exitCode = 1
      }
      else {
        console.log('PR 标题与正文格式校验通过。')
      }
    }
  }
  catch (error) {
    console.error(`PR 格式校验无法运行：${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
