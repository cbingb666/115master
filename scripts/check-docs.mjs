import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, relative, resolve } from 'node:path'
import process from 'node:process'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { toString } from 'mdast-util-to-string'

const DEV_DOC_REL_PATH = 'docs/development.md'
const DEV_DOC_REDIRECT_HINT = `开发/构建/贡献细节请写入 ${DEV_DOC_REL_PATH}。`
const README_OVERVIEW_HINT = `README.md 功能区只用于让用户总览插件的核心用途，不要堆积细碎功能、设置路径或规格明细（用户细则请精简合并或放入独立用户文档，开发/构建/贡献细节请写入 ${DEV_DOC_REL_PATH}）。`

const FEATURE_SECTION_HEADING_RE = /^(?:功能|核心功能|主要功能|功能总览|features?)$/i
const README_FEATURE_BUDGET = {
  maxSubsectionListItems: 4,
  maxTotalListItems: 10,
  maxNonEmptyLines: 35,
  maxChars: 900,
  maxListItemChars: 80,
}
const README_CONSECUTIVE_PREFIX_LIMIT = 3
const MECHANICAL_PREFIX_RE = /^(支持使用|支持|提供|可以|允许|能够|可|supports|support|provides|provide|allows|allow|enables|enable)(?:[\s\u4E00-\u9FFF\w]|$)/i
const MULTILEVEL_ARROW_MENU_RE = /(?:[^\s`"'<>|→-]{1,20}\s*(?:→|->)\s*){2,}[^\s`"'<>|→-]{1,20}/
const MULTILEVEL_GT_MENU_RE = /(?:[\p{L}\p{N}_-]{1,20}\s*>\s*){2,}[\p{L}\p{N}_-]{1,20}/u
const MARKDOWN_TABLE_SEPARATOR_RE = /^\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?$/

const README_JARGON_RULES = [
  { pattern: /裸哈希/g, suggestion: '改用「磁力或电驴链接」或删去细碎识别机制' },
  { pattern: /核对浮层/g, suggestion: '改用「下载确认提示」或直接说明结果' },
  { pattern: /协议接管|协议处理程序/g, suggestion: '改用「旧版磁力跳转」，并将清理细节下沉至 docs/retire-magnet.md' },
  { pattern: /自动尝试注销/g, suggestion: '改用通俗描述或下沉至 docs/retire-magnet.md' },
  { pattern: /A-B\s*片段/gi, suggestion: '删去细碎操作项或改用通俗描述' },
  { pattern: /\bBD-J\b/gi, suggestion: '光盘技术术语请下沉至 docs/playback-formats.md' },
  { pattern: /转码流/g, suggestion: '改用「转码视频」或下沉至 docs/playback-formats.md' },
  { pattern: /单脚本/g, suggestion: '内部架构词，改用「安装脚本后」或直接删去' },
  { pattern: /回退链条/g, suggestion: '内部实现词，改用「自动尝试其他可用播放方式」' },
  { pattern: /直调/g, suggestion: '内部实现词，改用「直接提交到 115」' },
  { pattern: /原画播放（Ultra）|Ultra\s*画质/gi, suggestion: '直接写「原画视频」或「原画播放」' },
  { pattern: /NFO\s*原文|切换(?:至|到)原文/g, suggestion: '细碎功能细节请从 README 总览中移除' },
  { pattern: /外部影片信息源|影片外部源/g, suggestion: '内部功能术语，非总览核心请精简移除' },
  { pattern: /\bMod\b/g, suggestion: '内部模块代号，改用「旧版 115 页面」' },
]

const SHELL_LANGS = new Set(['', 'sh', 'bash', 'shell', 'zsh', 'console'])

const PNPM_BUILTIN_SUBCOMMANDS = new Set([
  'add',
  'audit',
  'bin',
  'config',
  'create',
  'dedupe',
  'deploy',
  'dlx',
  'doctor',
  'env',
  'exec',
  'fetch',
  'help',
  'i',
  'import',
  'init',
  'install',
  'licenses',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'patch',
  'patch-commit',
  'patch-remove',
  'prune',
  'publish',
  'rebuild',
  'remove',
  'rm',
  'root',
  'run',
  'self-update',
  'server',
  'setup',
  'store',
  'uninstall',
  'unlink',
  'up',
  'update',
  'why',
])

const MEANINGLESS_LINK_TEXTS = new Set([
  'here',
  'click here',
  'link',
  'this link',
  'url',
  'more',
  'read more',
  'details',
  '这里',
  '点这里',
  '点击这里',
  '此处',
  '点此',
  '点击此处',
  '链接',
  '这个链接',
  '查看这里',
  '详情见此',
  '点我',
  '点击查看',
])

const DISALLOWED_EXTERNAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'example.com',
  'example.org',
  'example.net',
])

const README_FORBIDDEN_HEADING_PATTERNS = [
  /(?:开发|调试|环境要求|环境搭建|目录结构|包结构|源码结构|项目结构|仓库结构|架构|构建|编译|单元测试|集成测试|回归测试|自动化测试|测试指南|版本管理|发布流程|发版|贡献|开放功能|对外接口|CI\s*流水线|CI\s*检查|播放内核)/i,
  /^(?:测试|校验|发布|CI)$/i,
  /\b(?:development|developer(?:\s+guide)?|contributing|contribution|architecture|local\s+mock|monorepo|testing|debugging|ci\s+pipeline|build(?:ing)?\s+from\s+source|project\s+structure)\b/i,
]

const README_FORBIDDEN_COMMAND_PATTERNS = [
  /\bpnpm\s+(?:--[a-z0-9-]+|[\w:@/-]+)/i,
  /\bnpm\s+(?:run|ci|test|exec|pack|publish)\s+[\w:@/-]+/i,
  /\b(?:npx|yarn|bun)\s+(?:run|install|add|dev|build|test|exec)\b/i,
  /\bturbo\s+(?:run|watch)\b/i,
  /\b(?:vitest|oxlint|eslint|playwright|changeset|storybook|lint-staged|simple-git-hooks)\b/i,
  /\b(?:node|bash|sh|python3?)\s+(?:\.\/)?(?:scripts\/|\.github\/scripts\/|apps\/|packages\/)\S+/i,
  /\bgit\s+(?:clone|checkout|rebase|cherry-pick|push|pull|fetch)\b/i,
]

const README_FORBIDDEN_DETAIL_PATTERNS = [
  /\?scenario=[\w-]+/i,
  /\?recent=[\w-]+/i,
  /\/#\/video\/mock-[\w-]+/i,
  /\b(?:CHROME_PATH|FFMPEG_BIN|STASHDB_API_KEY|THEPORNDB_API_KEY|PR_BUILD_NUMBER|BRANCH_PORT)\b/,
  /@115master\/(?!mcp\b)[a-z0-9-]+/i,
  /\b(?:monorepo|vite-plugin-monkey|changesets?)\b/i,
  /workspace\s*构建缓存|TypeScript\s*类型检查|热重载/i,
]

const README_INTERNAL_PATH_PATTERNS = [
  /(?:\.\/)?(?:apps|packages|scripts|patches|src)\/[\w.@/-]+/g,
  /(?:\.\/)?\.github\/[\w.@/-]+/g,
  /(?:\.\/)?\.changeset(?:\/[\w.@/-]*)?/g,
  /(?:\.\/)?docs\/(?:development|integrations|agents)\/[\w.@/-]+/g,
  /(?:\.\/)?(?:CONTRIBUTING\.md|AGENTS\.md|CLAUDE\.md|package\.json|pnpm-workspace\.yaml|pnpm-lock\.yaml|turbo\.json|eslint\.config\.js|\.oxlintrc\.json|vitest\.shared\.ts|\.env\.local|\.env\.example|vite\.config\.ts)\b/g,
]

const SPONSOR_BLOCK_RE = /<!--\s*afdian-sponsors:start\s*-->[\s\S]*?<!--\s*afdian-sponsors:end\s*-->/g
const ALLOWED_SPONSOR_ASSET_RE = /\.\/\.github\/img\/(?:sponsors(?:-mobile)?|sponsor-button)\.svg(?:#still)?/g
const DECORATIVE_HEADING_HTML_RE = /<img\b|<a\s+(?:id|name)=/i
const URL_PLACEHOLDER_RE = /\$\{[^}]+\}|<[^>]+>|(?:^|\/)your[-_][\w-]*|\b(?:TODO|TBD)\b/i

function toPosixPath(filePath) {
  return String(filePath ?? '').replaceAll('\\', '/')
}

function normalizeRelativeUrl(rawUrl) {
  return rawUrl.trim().replace(/^\.\//, '')
}

function formatError(fileLabel, line, message) {
  return `${fileLabel}:${line}: ${message}`
}

function stripUrlsForPathScan(text) {
  return text.replace(/https?:\/\/[^\s)>"']+/gi, match => ' '.repeat(match.length))
}

function maskAllowedSponsorAssets(markdown) {
  return markdown.replace(SPONSOR_BLOCK_RE, block =>
    block.replace(ALLOWED_SPONSOR_ASSET_RE, match => ' '.repeat(match.length)))
}

function normalizeLinkText(text) {
  return text
    .trim()
    .replace(/^[「『【[\]()（）《》"'`]+|[」』】[\]()（）《》"'`.,!?;:。，！？；：]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

export function githubSlug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/ /g, '-')
}

function visitAst(node, callback) {
  if (!node || typeof node !== 'object')
    return
  callback(node)
  if (Array.isArray(node.children)) {
    for (const child of node.children)
      visitAst(child, callback)
  }
}

function headingVisibleText(headingNode) {
  return toString(headingNode, { includeHtml: false, includeImageAlt: false }).trim()
}

export function collectHeadingsAndAnchors(markdown) {
  const tree = fromMarkdown(markdown)
  const anchors = new Set()
  const slugCounts = new Map()
  const headings = []

  visitAst(tree, (node) => {
    if (node.type === 'heading') {
      const text = headingVisibleText(node)
      const baseSlug = githubSlug(text)
      if (baseSlug) {
        const count = slugCounts.get(baseSlug) ?? 0
        const uniqueSlug = count === 0 ? baseSlug : `${baseSlug}-${count}`
        slugCounts.set(baseSlug, count + 1)
        anchors.add(uniqueSlug)
      }
      headings.push({
        depth: node.depth,
        text,
        line: node.position?.start?.line ?? 1,
        node,
      })
    }

    if (node.type === 'html' && typeof node.value === 'string') {
      for (const match of node.value.matchAll(/<a\b[^>]+(?:\bid|\bname)=["']([^"']+)["']/gi))
        anchors.add(match[1].trim().toLowerCase())
    }
  })

  return { tree, headings, anchors }
}

function safeReadJson(filePath) {
  if (!existsSync(filePath))
    return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  }
  catch {
    return null
  }
}

export function loadRepoCatalog(rootDir) {
  const rootPkg = safeReadJson(resolve(rootDir, 'package.json')) ?? {}
  const rootScripts = new Set(Object.keys(rootPkg.scripts ?? {}))

  const workspaceScripts = new Map()
  const allWorkspaceScripts = new Set(rootScripts)

  for (const parent of ['apps', 'packages']) {
    const parentDir = resolve(rootDir, parent)
    if (!existsSync(parentDir))
      continue
    for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
      if (!entry.isDirectory())
        continue
      const pkg = safeReadJson(resolve(parentDir, entry.name, 'package.json'))
      if (!pkg?.name)
        continue
      const scripts = new Set(Object.keys(pkg.scripts ?? {}))
      workspaceScripts.set(pkg.name, scripts)
      for (const script of scripts)
        allWorkspaceScripts.add(script)
    }
  }

  const turboJson = safeReadJson(resolve(rootDir, 'turbo.json')) ?? {}
  const turboTasks = new Set()
  for (const taskKey of Object.keys(turboJson.tasks ?? {})) {
    turboTasks.add(taskKey)
    const hashIndex = taskKey.indexOf('#')
    if (hashIndex !== -1)
      turboTasks.add(taskKey.slice(hashIndex + 1))
  }

  return {
    rootScripts,
    workspaceScripts,
    allWorkspaceScripts,
    turboTasks,
  }
}

export function checkHeadings(markdown, fileLabel) {
  const { headings } = collectHeadingsAndAnchors(markdown)
  const errors = []

  const h1Headings = headings.filter(h => h.depth === 1)
  if (h1Headings.length === 0) {
    errors.push(formatError(fileLabel, 1, '缺少一级标题（# 标题）。每份文档必须包含且仅包含 1 个 H1 标题。'))
  }
  else if (h1Headings.length > 1) {
    for (const extra of h1Headings.slice(1)) {
      errors.push(
        formatError(fileLabel, extra.line, `发现多余的一级标题「${extra.text}」。每份文档只允许 1 个 H1 标题，请改用 ## 或更低层级。`),
      )
    }
  }

  if (headings.length > 0 && headings[0].depth !== 1) {
    errors.push(
      formatError(fileLabel, headings[0].line, `首个标题「${headings[0].text}」层级为 H${headings[0].depth}，不能跳过 H1 直接开始。`),
    )
  }

  let prevDepth = headings[0]?.depth ?? 1
  for (const heading of headings.slice(1)) {
    if (heading.depth > prevDepth + 1) {
      errors.push(
        formatError(fileLabel, heading.line, `标题「${heading.text}」层级从 H${prevDepth} 跳至 H${heading.depth}，禁止跳过中间标题层级。`),
      )
    }
    prevDepth = heading.depth
  }

  for (const heading of headings) {
    const htmlChild = heading.node.children?.find(
      child => child.type === 'html' && DECORATIVE_HEADING_HTML_RE.test(child.value ?? ''),
    )
    if (htmlChild) {
      errors.push(
        formatError(fileLabel, heading.line, `标题「${heading.text || htmlChild.value}」包含装饰图片或手写 HTML 锚点，请使用纯 Markdown 标题。`),
      )
    }
  }

  return errors
}

function extractHtmlLinks(htmlValue, startLine) {
  const results = []
  const lines = htmlValue.split('\n')

  for (const [offset, lineText] of lines.entries()) {
    const line = startLine + offset
    for (const match of lineText.matchAll(/<a\b[^>]+\bhref=(["'])([^"']*)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
      const [, , url, inner] = match
      const hasImg = /<img\b/i.test(inner)
      const text = inner.replace(/<[^>]+>/g, '').trim()
      results.push({
        kind: 'link',
        url: url.trim(),
        text,
        hasImageOnly: hasImg && text.length === 0,
        line,
      })
    }

    for (const match of lineText.matchAll(/<(?:img|source)\b[^>]+\b(?:src|srcset)=(["'])([^"']*)\1/gi)) {
      const [, , url] = match
      results.push({
        kind: 'media',
        url: url.trim(),
        text: '',
        hasImageOnly: true,
        line,
      })
    }
  }

  return results
}

function extractInlineSyntaxErrors(markdown, fileLabel) {
  const errors = []
  const lines = markdown.split('\n')
  let inFence = false
  let fenceChar = ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trimStart()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fenceChar = fenceMatch[1][0]
      }
      else if (fenceMatch[1][0] === fenceChar) {
        inFence = false
        fenceChar = ''
      }
      continue
    }
    if (inFence)
      continue

    const withoutInlineCode = line.replace(/`[^`]*`/g, '')
    const spacedLink = withoutInlineCode.match(/\[[^\]]+\]\s+\((?:https?:\/\/|\.?\/|#)[^)]+\)/)
    if (spacedLink) {
      errors.push(
        formatError(fileLabel, i + 1, `检测到残缺链接语法「${spacedLink[0]}」（方括号与圆括号之间不能有空格）。`),
      )
    }

    const unclosedLink = withoutInlineCode.match(/\[[^\]]+\]\((?:https?:\/\/|\.?\/)[^\s)]*$/)
    if (unclosedLink) {
      errors.push(
        formatError(fileLabel, i + 1, `检测到未闭合的 Markdown 链接「${unclosedLink[0]}」，请补全右括号。`),
      )
    }
  }

  return errors
}

function validateExternalUrl(rawUrl, fileLabel, line) {
  const errors = []
  if (/\s/.test(rawUrl)) {
    errors.push(formatError(fileLabel, line, `外链「${rawUrl}」包含空白字符，格式不合法。`))
    return errors
  }

  if (URL_PLACEHOLDER_RE.test(rawUrl)) {
    errors.push(formatError(fileLabel, line, `外链「${rawUrl}」包含占位符，请替换为真实可访问地址。`))
    return errors
  }

  let parsed
  try {
    parsed = new URL(rawUrl)
  }
  catch {
    errors.push(formatError(fileLabel, line, `外链「${rawUrl}」URL 格式不合法。`))
    return errors
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    errors.push(formatError(fileLabel, line, `链接「${rawUrl}」使用了不受支持的协议「${parsed.protocol}」，请使用标准 https:// 地址或仓库相对路径。`))
    return errors
  }

  const host = parsed.hostname.toLowerCase()
  if (
    DISALLOWED_EXTERNAL_HOSTS.has(host)
    || !host.includes('.')
    || host.endsWith('.local')
    || host.endsWith('.invalid')
    || host.endsWith('.example')
  ) {
    errors.push(formatError(fileLabel, line, `外链「${rawUrl}」指向本地或占位域名「${host}」，禁止作为文档外链。`))
  }

  return errors
}

export function checkLinks(markdown, { fileLabel, baseDir, rootDir, anchorCache = new Map() }) {
  const { tree, anchors: currentAnchors } = collectHeadingsAndAnchors(markdown)
  const errors = [...extractInlineSyntaxErrors(markdown, fileLabel)]
  const definitions = new Map()
  const entries = []

  visitAst(tree, (node) => {
    if (node.type === 'definition') {
      definitions.set(node.identifier.toLowerCase(), {
        url: (node.url ?? '').trim(),
        line: node.position?.start?.line ?? 1,
      })
    }
  })

  visitAst(tree, (node) => {
    const line = node.position?.start?.line ?? 1
    if (node.type === 'link') {
      const text = toString(node, { includeHtml: false, includeImageAlt: false }).trim()
      const hasImageOnly = text.length === 0 && Boolean(node.children?.some(c => c.type === 'image' || c.type === 'imageReference'))
      entries.push({ kind: 'link', url: (node.url ?? '').trim(), text, hasImageOnly, line })
    }
    else if (node.type === 'linkReference') {
      const def = definitions.get(node.identifier.toLowerCase())
      const text = toString(node, { includeHtml: false, includeImageAlt: false }).trim()
      const hasImageOnly = text.length === 0 && Boolean(node.children?.some(c => c.type === 'image' || c.type === 'imageReference'))
      if (def) {
        entries.push({ kind: 'link', url: def.url, text, hasImageOnly, line })
      }
      else {
        errors.push(formatError(fileLabel, line, `引用式链接 [${node.label ?? node.identifier}] 缺少对应定义。`))
      }
    }
    else if (node.type === 'image') {
      entries.push({ kind: 'media', url: (node.url ?? '').trim(), text: '', hasImageOnly: true, line })
    }
    else if (node.type === 'imageReference') {
      const def = definitions.get(node.identifier.toLowerCase())
      if (def)
        entries.push({ kind: 'media', url: def.url, text: '', hasImageOnly: true, line })
      else
        errors.push(formatError(fileLabel, line, `引用式图片 [${node.label ?? node.identifier}] 缺少对应定义。`))
    }
    else if (node.type === 'html' && typeof node.value === 'string') {
      entries.push(...extractHtmlLinks(node.value, line))
    }
  })

  for (const def of definitions.values()) {
    entries.push({ kind: 'definition', url: def.url, text: '', hasImageOnly: true, line: def.line })
  }

  for (const entry of entries) {
    const { kind, url, text, hasImageOnly, line } = entry

    if (kind === 'link' && !hasImageOnly) {
      const normalized = normalizeLinkText(text)
      if (!normalized || MEANINGLESS_LINK_TEXTS.has(normalized)) {
        errors.push(
          formatError(fileLabel, line, `链接文案「${text}」无明确含义，请改为说明目标内容的描述性链接文本。`),
        )
      }
    }

    if (!url) {
      errors.push(formatError(fileLabel, line, '存在空的链接目标，请补充有效路径或 URL。'))
      continue
    }

    if (/^(?:mailto|tel):/i.test(url))
      continue

    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      errors.push(...validateExternalUrl(url, fileLabel, line))
      continue
    }

    if (url.startsWith('//')) {
      errors.push(formatError(fileLabel, line, `链接「${url}」缺少显式协议，请使用完整 https:// 地址。`))
      continue
    }

    const hashIndex = url.indexOf('#')
    const rawTargetPath = hashIndex === -1 ? url : url.slice(0, hashIndex)
    const rawAnchor = hashIndex === -1 ? '' : url.slice(hashIndex + 1)

    let targetFilePath = null
    let targetAnchors = currentAnchors

    if (rawTargetPath) {
      let decodedPath = rawTargetPath
      try {
        decodedPath = decodeURIComponent(rawTargetPath)
      }
      catch {
        errors.push(formatError(fileLabel, line, `相对链接「${url}」包含无法解码的 URL 编码。`))
        continue
      }

      targetFilePath = resolve(baseDir, decodedPath)
      if (!existsSync(targetFilePath)) {
        const displayRel = toPosixPath(relative(rootDir, targetFilePath))
        errors.push(formatError(fileLabel, line, `相对链接「${url}」的目标不存在（期望路径：${displayRel}）。`))
        continue
      }

      if (rawAnchor && extname(targetFilePath).toLowerCase() === '.md') {
        if (!anchorCache.has(targetFilePath)) {
          const content = readFileSync(targetFilePath, 'utf8')
          anchorCache.set(targetFilePath, collectHeadingsAndAnchors(content).anchors)
        }
        targetAnchors = anchorCache.get(targetFilePath)
      }
    }

    if (rawAnchor && (!targetFilePath || extname(targetFilePath).toLowerCase() === '.md')) {
      let decodedAnchor = rawAnchor
      try {
        decodedAnchor = decodeURIComponent(rawAnchor)
      }
      catch {
        decodedAnchor = rawAnchor
      }
      const normalizedAnchor = decodedAnchor.trim().toLowerCase()
      if (!targetAnchors.has(normalizedAnchor)) {
        errors.push(
          formatError(fileLabel, line, `链接「${url}」中的锚点「#${decodedAnchor}」在目标文档中不存在。`),
        )
      }
    }
  }

  return errors
}

function collectMarkdownLinks(markdown) {
  const { tree } = collectHeadingsAndAnchors(markdown)
  const definitions = new Map()
  const links = []

  visitAst(tree, (node) => {
    if (node.type === 'definition') {
      definitions.set(node.identifier.toLowerCase(), (node.url ?? '').trim())
    }
  })

  visitAst(tree, (node) => {
    const line = node.position?.start?.line ?? 1
    if (node.type === 'link') {
      links.push({ url: (node.url ?? '').trim(), line })
    }
    else if (node.type === 'linkReference') {
      const url = definitions.get(node.identifier.toLowerCase())
      if (url)
        links.push({ url, line })
    }
    else if (node.type === 'html' && typeof node.value === 'string') {
      for (const item of extractHtmlLinks(node.value, line)) {
        if (item.kind === 'link')
          links.push({ url: item.url, line: item.line })
      }
    }
  })

  return links
}

export function checkReadmeBoundary(markdown, { fileLabel = 'README.md', rootDir }) {
  const errors = []
  const { headings } = collectHeadingsAndAnchors(markdown)
  const lines = markdown.split('\n')

  for (const heading of headings) {
    if (heading.depth === 1)
      continue
    if (README_FORBIDDEN_HEADING_PATTERNS.some(pattern => pattern.test(heading.text))) {
      errors.push(
        formatError(fileLabel, heading.line, `禁止出现内部/开发者章节标题「${heading.text}」。${DEV_DOC_REDIRECT_HINT}`),
      )
    }
  }

  const links = collectMarkdownLinks(markdown)
  const devDocLinks = links.filter((item) => {
    const target = normalizeRelativeUrl(item.url.split('#')[0])
    return target === DEV_DOC_REL_PATH
  })

  if (devDocLinks.length === 0) {
    errors.push(
      formatError(fileLabel, lines.length, `缺少指向 ${DEV_DOC_REL_PATH} 的有效链接。请在 README.md 底部添加清晰的开发者文档入口链接。`),
    )
  }
  else {
    const bottomThreshold = Math.max(1, Math.floor(lines.length * 0.7))
    const hasBottomLink = devDocLinks.some(item => item.line >= bottomThreshold)
    if (!hasBottomLink) {
      errors.push(
        formatError(fileLabel, devDocLinks[0].line, `指向 ${DEV_DOC_REL_PATH} 的链接应位于 README.md 底部，避免在正文前部暴露开发者入口。`),
      )
    }
    if (!existsSync(resolve(rootDir, DEV_DOC_REL_PATH))) {
      errors.push(formatError(fileLabel, devDocLinks[0].line, `目标文档 ${DEV_DOC_REL_PATH} 不存在。`))
    }
  }

  const masked = maskAllowedSponsorAssets(markdown)
  const maskedLines = masked.split('\n')

  for (let i = 0; i < maskedLines.length; i++) {
    const lineNum = i + 1
    const rawLine = maskedLines[i]
    const pathScanLine = stripUrlsForPathScan(rawLine)

    for (const pattern of README_FORBIDDEN_COMMAND_PATTERNS) {
      const match = pathScanLine.match(pattern)
      if (match) {
        errors.push(
          formatError(fileLabel, lineNum, `禁止包含开发者或构建命令「${match[0].trim()}」。${DEV_DOC_REDIRECT_HINT}`),
        )
        break
      }
    }

    for (const pattern of README_FORBIDDEN_DETAIL_PATTERNS) {
      const match = pathScanLine.match(pattern)
      if (match) {
        errors.push(
          formatError(fileLabel, lineNum, `禁止包含内部开发或调试细节「${match[0].trim()}」。${DEV_DOC_REDIRECT_HINT}`),
        )
        break
      }
    }

    const seenPaths = new Set()
    for (const pattern of README_INTERNAL_PATH_PATTERNS) {
      for (const match of pathScanLine.matchAll(pattern)) {
        const hit = match[0].replace(/[),.;:]+$/, '')
        const normalizedHit = normalizeRelativeUrl(hit)
        if (normalizedHit === DEV_DOC_REL_PATH || seenPaths.has(hit))
          continue
        seenPaths.add(hit)
        errors.push(
          formatError(fileLabel, lineNum, `禁止引用仓库内部路径「${hit}」。${DEV_DOC_REDIRECT_HINT}`),
        )
      }
    }
  }

  return errors
}

function listItemFirstLineText(listItem) {
  const firstBlock = listItem.children?.[0]
  if (!firstBlock)
    return ''
  return toString(firstBlock, { includeHtml: false, includeImageAlt: false }).trim()
}

function extractMechanicalPrefix(text) {
  const cleaned = text.replace(/^[「『【(["'`]+/, '').trim()
  const match = cleaned.match(MECHANICAL_PREFIX_RE)
  return match ? match[1].toLowerCase() : null
}

function countCompactChars(text) {
  return text.replace(/\s+/g, '').length
}

function findFeatureSection(tree) {
  const children = tree.children ?? []
  const startIndex = children.findIndex(
    node => node.type === 'heading' && node.depth === 2 && FEATURE_SECTION_HEADING_RE.test(headingVisibleText(node)),
  )
  if (startIndex === -1)
    return null

  let endIndex = children.length
  for (let i = startIndex + 1; i < children.length; i++) {
    if (children[i].type === 'heading' && children[i].depth <= 2) {
      endIndex = i
      break
    }
  }

  return {
    heading: children[startIndex],
    blocks: children.slice(startIndex + 1, endIndex),
  }
}

export function checkReadmeCopyQuality(markdown, { fileLabel = 'README.md' } = {}) {
  const errors = []
  const { tree } = collectHeadingsAndAnchors(markdown)

  visitAst(tree, (node) => {
    if (node.type !== 'list')
      return
    let runPrefix = null
    let runStartLine = 1
    let runCount = 0

    const flushRun = () => {
      if (runPrefix && runCount >= README_CONSECUTIVE_PREFIX_LIMIT) {
        errors.push(
          formatError(
            fileLabel,
            runStartLine,
            `列表连续 ${runCount} 条以「${runPrefix}」开头，过于机械。请用自然的人话概括核心用途，不要写「${runPrefix}……」流水账。`,
          ),
        )
      }
    }

    for (const item of node.children ?? []) {
      const prefix = extractMechanicalPrefix(listItemFirstLineText(item))
      const line = item.position?.start?.line ?? 1
      if (prefix && prefix === runPrefix) {
        runCount++
      }
      else {
        flushRun()
        runPrefix = prefix
        runStartLine = line
        runCount = prefix ? 1 : 0
      }
    }
    flushRun()
  })

  const featureSection = findFeatureSection(tree)
  if (featureSection) {
    const sectionLine = featureSection.heading.position?.start?.line ?? 1
    let totalListItems = 0
    let currentSubheading = null
    let currentSubheadingItems = 0

    const flushSubheadingBudget = () => {
      if (currentSubheading && currentSubheadingItems > README_FEATURE_BUDGET.maxSubsectionListItems) {
        errors.push(
          formatError(
            fileLabel,
            currentSubheading.line,
            `功能子节「${currentSubheading.text}」包含 ${currentSubheadingItems} 条清单，超过总览上限（最多 ${README_FEATURE_BUDGET.maxSubsectionListItems} 条）。${README_OVERVIEW_HINT}`,
          ),
        )
      }
    }

    for (const block of featureSection.blocks) {
      if (block.type === 'heading' && block.depth >= 3) {
        flushSubheadingBudget()
        currentSubheading = {
          text: headingVisibleText(block),
          line: block.position?.start?.line ?? sectionLine,
        }
        currentSubheadingItems = 0
        continue
      }

      if (block.type === 'list') {
        const items = block.children ?? []
        totalListItems += items.length
        currentSubheadingItems += items.length
        for (const item of items) {
          const itemText = toString(item, { includeHtml: false, includeImageAlt: false }).trim()
          const itemChars = countCompactChars(itemText)
          if (itemChars > README_FEATURE_BUDGET.maxListItemChars) {
            errors.push(
              formatError(
                fileLabel,
                item.position?.start?.line ?? sectionLine,
                `功能条目过长（${itemChars} 字，上限 ${README_FEATURE_BUDGET.maxListItemChars} 字）。${README_OVERVIEW_HINT}`,
              ),
            )
          }
        }
      }
    }
    flushSubheadingBudget()

    if (totalListItems > README_FEATURE_BUDGET.maxTotalListItems) {
      errors.push(
        formatError(
          fileLabel,
          sectionLine,
          `功能区总清单条数为 ${totalListItems} 条，超过总览上限（最多 ${README_FEATURE_BUDGET.maxTotalListItems} 条）。${README_OVERVIEW_HINT}`,
        ),
      )
    }

    const lines = markdown.split('\n')
    const startLine = (featureSection.heading.position?.end?.line ?? sectionLine) + 1
    const lastBlock = featureSection.blocks.at(-1)
    const endLine = lastBlock?.position?.end?.line ?? startLine - 1
    const nonEmptyLines = lines
      .slice(Math.max(0, startLine - 1), Math.max(0, endLine))
      .filter(line => line.trim().length > 0)
      .length

    if (nonEmptyLines > README_FEATURE_BUDGET.maxNonEmptyLines) {
      errors.push(
        formatError(
          fileLabel,
          sectionLine,
          `功能区有效行数为 ${nonEmptyLines} 行，超过总览篇幅上限（最多 ${README_FEATURE_BUDGET.maxNonEmptyLines} 行）。${README_OVERVIEW_HINT}`,
        ),
      )
    }

    const plainText = featureSection.blocks
      .map(block => toString(block, { includeHtml: false, includeImageAlt: false }))
      .join('')
    const totalChars = countCompactChars(plainText)
    if (totalChars > README_FEATURE_BUDGET.maxChars) {
      errors.push(
        formatError(
          fileLabel,
          sectionLine,
          `功能区有效字数为 ${totalChars} 字，超过总览字数上限（最多 ${README_FEATURE_BUDGET.maxChars} 字）。${README_OVERVIEW_HINT}`,
        ),
      )
    }
  }

  const masked = maskAllowedSponsorAssets(markdown)
  const maskedLines = masked.split('\n')
  let inFence = false
  let fenceChar = ''

  for (let i = 0; i < maskedLines.length; i++) {
    const lineNum = i + 1
    const rawLine = maskedLines[i]
    const trimmed = rawLine.trimStart()

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      if (!inFence) {
        inFence = true
        fenceChar = fenceMatch[1][0]
      }
      else if (fenceMatch[1][0] === fenceChar) {
        inFence = false
        fenceChar = ''
      }
      continue
    }
    if (inFence)
      continue

    if (
      i > 0
      && MARKDOWN_TABLE_SEPARATOR_RE.test(trimmed)
      && maskedLines[i - 1].includes('|')
    ) {
      errors.push(
        formatError(
          fileLabel,
          lineNum - 1,
          `禁止在 README.md 中堆砌规格或格式兼容明细表。${README_OVERVIEW_HINT}`,
        ),
      )
    }

    const scanLine = stripUrlsForPathScan(rawLine).replace(/<[^>]+>/g, ' ')
    const arrowMenuMatch = scanLine.match(MULTILEVEL_ARROW_MENU_RE)
    const gtMenuMatch = !trimmed.startsWith('>') ? scanLine.match(MULTILEVEL_GT_MENU_RE) : null
    const menuMatch = arrowMenuMatch ?? gtMenuMatch
    if (menuMatch) {
      errors.push(
        formatError(
          fileLabel,
          lineNum,
          `禁止在 README.md 中写入多层设置菜单路径「${menuMatch[0].trim()}」。${README_OVERVIEW_HINT}`,
        ),
      )
    }

    for (const rule of README_JARGON_RULES) {
      for (const match of scanLine.matchAll(rule.pattern)) {
        errors.push(
          formatError(
            fileLabel,
            lineNum,
            `包含非普通用户术语「${match[0]}」，建议：${rule.suggestion}。`,
          ),
        )
      }
    }
  }

  return errors
}

function tokenizeCommand(command) {
  const tokens = []
  const tokenRe = /"([^"]*)"|'([^']*)'|(\S+)/g
  for (const match of command.matchAll(tokenRe))
    tokens.push(match[1] ?? match[2] ?? match[3])
  return tokens
}

function splitShellCommands(rawCode, startLine) {
  const rawLines = rawCode.split('\n')
  const logicalLines = []
  let buffer = ''
  let bufferStartLine = startLine

  for (let i = 0; i < rawLines.length; i++) {
    const lineNum = startLine + i
    const trimmed = rawLines[i].trim()
    if (!buffer) {
      if (!trimmed || trimmed.startsWith('#'))
        continue
      bufferStartLine = lineNum
    }
    if (trimmed.endsWith('\\')) {
      buffer = `${buffer} ${trimmed.slice(0, -1)}`.trim()
      continue
    }
    buffer = `${buffer} ${trimmed}`.trim()
    logicalLines.push({ text: buffer, line: bufferStartLine })
    buffer = ''
  }

  if (buffer)
    logicalLines.push({ text: buffer, line: bufferStartLine })

  const commands = []
  for (const entry of logicalLines) {
    const withoutComment = entry.text.replace(/\s+#.*$/, '').trim()
    if (!withoutComment)
      continue
    for (const part of withoutComment.split(/\s*(?:&&|\|\||;)\s*/)) {
      const cleaned = part.replace(/^\$\s+/, '').trim()
      if (cleaned)
        commands.push({ text: cleaned, line: entry.line })
    }
  }

  return commands
}

function isCheckableRepoFileArg(arg) {
  if (!arg || arg.startsWith('-'))
    return false
  if (/[*<>[\]$]/.test(arg))
    return false
  if (/^(?:https?:|\/)/.test(arg))
    return false
  const normalized = normalizeRelativeUrl(arg)
  if (
    normalized.startsWith('.audit/')
    || normalized.startsWith('output/')
    || normalized.startsWith('data.local/')
    || normalized.startsWith('dist/')
  ) {
    return false
  }
  return normalized.includes('/') || /\.(?:mjs|cjs|js|ts|sh|py)$/.test(normalized)
}

function stripFilterModifiers(filterSpec) {
  return filterSpec.replace(/^\.\.\./, '').replace(/\^?\.\.\.$/, '')
}

function validateTurboCommand(tokens, { catalog, fileLabel, line, rawCommand }) {
  const errors = []
  const subcommand = tokens[1]
  if (subcommand !== 'run' && subcommand !== 'watch')
    return errors

  const taskTokens = []
  for (let i = 2; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '--')
      break
    if (token.startsWith('--filter='))
      continue
    if (token === '--filter' || token === '-F' || token === '--concurrency') {
      i++
      continue
    }
    if (token.startsWith('-'))
      continue
    taskTokens.push(token)
  }

  for (const taskSpec of taskTokens) {
    if (taskSpec.includes('#')) {
      const [pkgName, scriptName] = taskSpec.split('#')
      const pkgScripts = catalog.workspaceScripts.get(pkgName)
      if (!pkgScripts) {
        errors.push(formatError(fileLabel, line, `命令「${rawCommand}」引用的 workspace 包「${pkgName}」不存在。`))
      }
      else if (!pkgScripts.has(scriptName)) {
        errors.push(formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本「${scriptName}」在 ${pkgName} 的 package.json 中不存在。`))
      }
      continue
    }

    if (!catalog.turboTasks.has(taskSpec) && !catalog.allWorkspaceScripts.has(taskSpec)) {
      errors.push(formatError(fileLabel, line, `命令「${rawCommand}」引用的 Turbo 任务「${taskSpec}」在 turbo.json 或各 workspace 中均不存在。`))
    }
  }

  return errors
}

function validateSingleCommand(rawCommand, { catalog, rootDir, fileLabel, line }) {
  const errors = []
  const tokens = tokenizeCommand(rawCommand)
  if (tokens.length === 0)
    return errors

  const bin = tokens[0]

  if (bin === 'pnpm') {
    const filters = []
    let recursive = false
    let idx = 1

    while (idx < tokens.length) {
      const token = tokens[idx]
      if (token === '--filter' || token === '-F') {
        if (tokens[idx + 1])
          filters.push(tokens[idx + 1])
        idx += 2
        continue
      }
      if (token.startsWith('--filter=')) {
        filters.push(token.slice('--filter='.length))
        idx++
        continue
      }
      if (token === '--dir' || token === '-C') {
        idx += 2
        continue
      }
      if (token === '-r' || token === '--recursive') {
        recursive = true
        idx++
        continue
      }
      if (token === '--silent' || token === '-s' || token === '--if-present' || token === '-w' || token === '--include-workspace-root') {
        idx++
        continue
      }
      if (token.startsWith('-')) {
        idx++
        continue
      }
      break
    }

    let subcommand = tokens[idx]
    if (!subcommand)
      return errors

    if (subcommand === 'exec') {
      const nested = tokens.slice(idx + 1)
      if (nested[0] === 'turbo')
        return validateTurboCommand(nested, { catalog, fileLabel, line, rawCommand })
      return errors
    }

    if (subcommand === 'run') {
      subcommand = tokens[idx + 1]
      if (!subcommand)
        return errors
    }
    else if (PNPM_BUILTIN_SUBCOMMANDS.has(subcommand)) {
      return errors
    }

    if (filters.length > 0) {
      for (const filter of filters) {
        if (filter.startsWith('!') || filter.includes('*') || filter.includes('{'))
          continue
        const pkgName = stripFilterModifiers(filter)
        const pkgScripts = catalog.workspaceScripts.get(pkgName)
        if (!pkgScripts) {
          errors.push(formatError(fileLabel, line, `命令「${rawCommand}」引用的 workspace 包「${pkgName}」不存在。`))
        }
        else if (!pkgScripts.has(subcommand)) {
          errors.push(
            formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本「${subcommand}」在 ${pkgName} 的 package.json 中不存在。`),
          )
        }
      }
      return errors
    }

    if (recursive) {
      if (!catalog.allWorkspaceScripts.has(subcommand)) {
        errors.push(
          formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本「${subcommand}」在仓库所有 package.json 中均不存在。`),
        )
      }
      return errors
    }

    if (!catalog.rootScripts.has(subcommand)) {
      errors.push(
        formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本「${subcommand}」在根 package.json 中不存在。`),
      )
    }
    return errors
  }

  if (bin === 'npm' && tokens[1] === 'run' && tokens[2]) {
    if (!catalog.rootScripts.has(tokens[2])) {
      errors.push(
        formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本「${tokens[2]}」在根 package.json 中不存在。`),
      )
    }
    return errors
  }

  if (bin === 'turbo') {
    return validateTurboCommand(tokens, { catalog, fileLabel, line, rawCommand })
  }

  if (bin === 'node' || bin === 'bash' || bin === 'sh' || bin === 'python3' || bin === 'python') {
    let idx = 1
    while (idx < tokens.length && tokens[idx].startsWith('-')) {
      if (tokens[idx] === '-e' || tokens[idx] === '-p' || tokens[idx] === '-c')
        return errors
      idx++
    }
    const target = tokens[idx]
    if (isCheckableRepoFileArg(target)) {
      const normalized = normalizeRelativeUrl(target)
      if (!existsSync(resolve(rootDir, normalized))) {
        errors.push(
          formatError(fileLabel, line, `命令「${rawCommand}」引用的脚本文件「${target}」在仓库中不存在。`),
        )
      }
    }
  }

  return errors
}

export function checkCommands(markdown, { catalog, rootDir, fileLabel }) {
  const tree = fromMarkdown(markdown)
  const errors = []

  visitAst(tree, (node) => {
    if (node.type === 'code') {
      const lang = (node.lang ?? '').trim().toLowerCase()
      if (!SHELL_LANGS.has(lang))
        return
      const startLine = (node.position?.start?.line ?? 1) + 1
      for (const cmd of splitShellCommands(node.value ?? '', startLine))
        errors.push(...validateSingleCommand(cmd.text, { catalog, rootDir, fileLabel, line: cmd.line }))
    }
    else if (node.type === 'inlineCode') {
      const value = (node.value ?? '').trim()
      if (!/^(?:pnpm|npm\s+run|turbo\s+(?:run|watch)|(?:node|bash|sh|python3?)\s+)/.test(value))
        return
      const line = node.position?.start?.line ?? 1
      for (const cmd of splitShellCommands(value, line))
        errors.push(...validateSingleCommand(cmd.text, { catalog, rootDir, fileLabel, line: cmd.line }))
    }
  })

  return errors
}

export function checkDocument(markdown, { fileLabel, baseDir, rootDir, catalog, isReadme = false, anchorCache = new Map() }) {
  const errors = []
  errors.push(...checkHeadings(markdown, fileLabel))
  if (isReadme) {
    errors.push(...checkReadmeBoundary(markdown, { fileLabel, rootDir }))
    errors.push(...checkReadmeCopyQuality(markdown, { fileLabel }))
  }
  errors.push(...checkLinks(markdown, { fileLabel, baseDir, rootDir, anchorCache }))
  errors.push(...checkCommands(markdown, { catalog, rootDir, fileLabel }))
  return errors
}

function displayFileLabel(rootDir, filePath, fallback) {
  const rel = toPosixPath(relative(rootDir, filePath))
  if (!rel)
    return fallback
  return rel.startsWith('..') ? toPosixPath(filePath) : rel
}

export function checkDocs({
  rootDir = process.cwd(),
  readmePath = resolve(rootDir, 'README.md'),
  devDocPath = resolve(rootDir, DEV_DOC_REL_PATH),
  readmeLabel,
  devDocLabel,
} = {}) {
  const catalog = loadRepoCatalog(rootDir)
  const anchorCache = new Map()
  const errors = []

  const targets = [
    {
      path: readmePath,
      label: readmeLabel ?? displayFileLabel(rootDir, readmePath, 'README.md'),
      baseDir: rootDir,
      isReadme: true,
    },
    {
      path: devDocPath,
      label: devDocLabel ?? displayFileLabel(rootDir, devDocPath, DEV_DOC_REL_PATH),
      baseDir: dirname(resolve(rootDir, DEV_DOC_REL_PATH)),
      isReadme: false,
    },
  ]

  for (const target of targets) {
    if (!existsSync(target.path)) {
      errors.push(formatError(target.label, 1, `文档文件不存在（${target.path}）。`))
      continue
    }
    const markdown = readFileSync(target.path, 'utf8')
    errors.push(...checkDocument(markdown, {
      fileLabel: target.label,
      baseDir: target.baseDir,
      rootDir,
      catalog,
      isReadme: target.isReadme,
      anchorCache,
    }))
  }

  return errors
}

function parseCliArgs(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--')
      continue
    if (arg === '--root' && argv[i + 1]) {
      options.rootDir = resolve(argv[++i])
      continue
    }
    if (arg === '--readme' && argv[i + 1]) {
      options.readmePath = resolve(argv[++i])
      continue
    }
    if (arg === '--dev-doc' && argv[i + 1]) {
      options.devDocPath = resolve(argv[++i])
      continue
    }
  }
  return options
}

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2))
  const errors = checkDocs(options)
  if (errors.length > 0) {
    console.error(`文档校验失败（共 ${errors.length} 处问题）：\n${errors.map(err => `- ${err}`).join('\n')}`)
    process.exitCode = 1
  }
  else {
    console.log('文档校验通过：README.md 终端用户边界、标题层级、链接与 docs/development.md 命令引用均有效。')
  }
}
