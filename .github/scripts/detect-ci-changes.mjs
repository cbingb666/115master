import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import process from 'node:process'

const NON_MONKEY_PACKAGES = new Set([
  'mcp',
  'playwright115',
  'node-runtime',
  'eslint-config',
])

const ROOT_FULL_SCOPE_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  '.oxlintrc.json',
  'eslint.config.js',
  'vitest.shared.ts',
])

const MONKEY_BUILD_ROOT_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
])

export function normalizePath(file) {
  return String(file ?? '').replaceAll('\\', '/').replace(/^\.\//, '')
}

export function isDocsOnlyFile(rawFile) {
  const file = normalizePath(rawFile)
  if (!file)
    return true
  if (
    file === 'README.md'
    || file.endsWith('/README.md')
    || file === 'CHANGELOG.md'
    || file.endsWith('/CHANGELOG.md')
    || file === 'CONTRIBUTING.md'
    || file === 'AGENTS.md'
    || file.endsWith('/AGENTS.md')
    || file === 'CLAUDE.md'
    || file.endsWith('/CLAUDE.md')
  ) {
    return true
  }
  return (
    file.startsWith('docs/')
    || file.startsWith('.changeset/')
    || file.startsWith('apps/monkey/release-notes/')
    || file.startsWith('.github/ISSUE_TEMPLATE/')
  )
}

export function isFullScopeFile(rawFile) {
  const file = normalizePath(rawFile)
  if (isDocsOnlyFile(file))
    return false
  if (ROOT_FULL_SCOPE_FILES.has(file))
    return true
  return (
    file.startsWith('patches/')
    || file.startsWith('packages/tsconfig/')
    || file.startsWith('packages/eslint-config/')
    || file.startsWith('.github/workflows/')
    || file.startsWith('.github/actions/')
    || file.startsWith('.github/scripts/')
    || file.startsWith('scripts/')
  )
}

export function isMonkeyAffectedFile(rawFile) {
  const file = normalizePath(rawFile)
  if (isDocsOnlyFile(file))
    return false
  if (file.startsWith('apps/monkey/'))
    return true
  if (file.startsWith('packages/')) {
    const pkgDir = file.split('/')[1] ?? ''
    if (!NON_MONKEY_PACKAGES.has(pkgDir))
      return true
  }
  if (MONKEY_BUILD_ROOT_FILES.has(file))
    return true
  return (
    file.startsWith('patches/')
    || file.startsWith('packages/tsconfig/')
    || file === '.github/workflows/pr-preview.yml'
    || file === '.github/workflows/preview-release.yml'
    || file === '.github/workflows/pr-build-comment.yml'
    || file === '.github/workflows/release.yml'
    || file === '.github/scripts/userscript-artifacts.mjs'
    || file === '.github/scripts/test-userscript-builds.mjs'
    || file === '.github/scripts/test-magnet-links.mjs'
    || file === '.github/scripts/pr-build-fixture.mjs'
    || file === '.github/scripts/pr-build-r2.mjs'
    || file === '.github/scripts/publish-stable-release.mjs'
    || file === '.github/scripts/comment-pr-test-build.mjs'
    || file === '.github/scripts/publish-preview-release.mjs'
    || file === '.github/workflows/blocking-ci.yml'
    || file === '.github/workflows/postmerge-ci.yml'
    || file.startsWith('.github/actions/setup/')
    || file.startsWith('.github/actions/upload-userscripts/')
    || file === '.github/scripts/detect-ci-changes.mjs'
  )
}

export function isVideoBeautyFile(rawFile) {
  const file = normalizePath(rawFile)
  if (isDocsOnlyFile(file))
    return false
  return (
    file.startsWith('packages/player-features/src/videoColor/')
    || file === 'packages/player-ui/src/components/PlayerViewport.css'
    || file === 'packages/player-ui/src/components/PlayerViewport.tsx'
    || file.startsWith('apps/monkey/dev/fixtures/video-beauty/')
    || file === 'pnpm-lock.yaml'
    || file === '.github/workflows/blocking-ci.yml'
    || file.startsWith('.github/actions/setup/')
    || file === '.github/scripts/detect-ci-changes.mjs'
  )
}

export function isCdnFile(rawFile) {
  const file = normalizePath(rawFile)
  if (isDocsOnlyFile(file))
    return false
  return (
    file === 'apps/monkey/vite.config.ts'
    || file === 'apps/monkey/package.json'
    || file.startsWith('apps/monkey/plugins/')
    || file.startsWith('packages/shared/src/cdn/')
    || file === 'packages/shared/package.json'
    || file.startsWith('patches/')
    || file === 'pnpm-lock.yaml'
    || file === '.github/scripts/cdn-vendor.sh'
    || file === '.github/workflows/blocking-ci.yml'
    || file.startsWith('.github/actions/setup/')
    || file === '.github/scripts/detect-ci-changes.mjs'
  )
}

export function classifyChangedFiles(files) {
  const normalized = files.map(normalizePath).filter(Boolean)
  let code = false
  let fullScope = false
  let monkey = false
  let packages = false
  let videoBeauty = false
  let cdn = false

  for (const file of normalized) {
    if (isDocsOnlyFile(file))
      continue
    code = true
    if (isFullScopeFile(file))
      fullScope = true
    if (isMonkeyAffectedFile(file))
      monkey = true
    if (file.startsWith('packages/'))
      packages = true
    if (isVideoBeautyFile(file))
      videoBeauty = true
    if (isCdnFile(file))
      cdn = true
  }

  if (fullScope) {
    packages = true
  }

  return {
    code,
    full_scope: fullScope,
    monkey,
    packages,
    video_beauty: videoBeauty,
    cdn,
  }
}

export function fullFallbackOutputs(baseSha = '') {
  return {
    code: true,
    full_scope: true,
    monkey: true,
    packages: true,
    video_beauty: true,
    cdn: true,
    base_sha: baseSha,
  }
}

function defaultRunGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

export function detectCiChanges({
  eventName = process.env.EVENT ?? '',
  baseSha = process.env.BASE ?? '',
  cwd = process.cwd(),
  runGit = defaultRunGit,
} = {}) {
  if (eventName === 'workflow_dispatch' || !baseSha)
    return fullFallbackOutputs('')

  try {
    runGit(['cat-file', '-e', `${baseSha}^{commit}`], cwd)
  }
  catch {
    return fullFallbackOutputs('')
  }

  let effectiveBase = baseSha
  try {
    const merged = runGit(['merge-base', baseSha, 'HEAD'], cwd).trim()
    if (merged)
      effectiveBase = merged
  }
  catch {
    effectiveBase = baseSha
  }

  const diffRaw = runGit(['diff', '--name-only', '--no-renames', '-z', effectiveBase, 'HEAD'], cwd)
  const files = diffRaw.split('\0').filter(Boolean)
  const classified = classifyChangedFiles(files)
  return {
    ...classified,
    base_sha: effectiveBase,
  }
}

function writeGithubOutputs(outputs, outputPath) {
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`)
  if (outputPath) {
    appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8')
  }
  else {
    process.stdout.write(`${lines.join('\n')}\n`)
  }
}

if (import.meta.main) {
  const outputs = detectCiChanges()
  writeGithubOutputs(outputs, process.env.GITHUB_OUTPUT)
}
