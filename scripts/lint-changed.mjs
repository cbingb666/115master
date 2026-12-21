import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { extname, posix, relative, resolve } from 'node:path'
import process from 'node:process'

const OXLINT_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.jsx',
  '.ts',
  '.cts',
  '.mts',
  '.tsx',
  '.vue',
])

const LINTABLE_EXTENSIONS = new Set([
  ...OXLINT_EXTENSIONS,
  '.json',
  '.jsonc',
  '.json5',
  '.yaml',
  '.yml',
  '.css',
  '.scss',
  '.less',
  '.html',
  '.md',
])

const IGNORED_SEGMENTS = [
  '.audit/',
  'output/',
  '.playwright-cli/',
  '.turbo/',
  'node_modules/',
  'docs/',
  'coverage/',
  'dist/',
  'storybook-static/',
]

const ESLINT_CONFIG_FILES = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.ts']
const CACHE_LOCATION = 'node_modules/.cache/eslint/.eslintcache'

function runGit(root, args) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
  })
  if (result.error)
    throw result.error
  if (result.status !== 0)
    throw new Error(result.stderr || `git ${args[0]} failed with code ${result.status}`)
  return result.stdout ?? ''
}

/** 解析命令行参数：支持 `--base <ref>` / `--base=<ref>`，其余参数透传给 ESLint。 */
function parseCliArgs(argv) {
  let base
  const eslintArgs = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--')
      continue
    if (arg === '--base') {
      base = argv[++i]
      continue
    }
    if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length)
      continue
    }
    eslintArgs.push(arg)
  }

  return { base, eslintArgs }
}

function collectStatusFiles(root) {
  const entries = runGit(root, ['status', '--porcelain=v1', '-z', '-uall']).split('\0')
  const files = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (!entry)
      continue
    const status = entry.slice(0, 2)
    const filePath = entry.slice(3)
    if (filePath)
      files.push(filePath)
    if (status.includes('R') || status.includes('C'))
      i++
  }
  return files
}

function collectBaseDiffFiles(root, base) {
  return runGit(root, ['diff', '--name-only', '--diff-filter=ACMR', '-z', `${base}...HEAD`])
    .split('\0')
    .filter(Boolean)
}

function isLintableRepoPath(root, relPath) {
  if (!existsSync(resolve(root, relPath)))
    return false
  if (relPath === 'AGENTS.md' || relPath.endsWith('/AGENTS.md'))
    return false
  if (IGNORED_SEGMENTS.some(prefix => relPath.startsWith(prefix) || relPath.includes(`/${prefix}`)))
    return false
  return LINTABLE_EXTENSIONS.has(extname(relPath).toLowerCase())
}

function packageHasLintTarget(pkgDir) {
  if (ESLINT_CONFIG_FILES.some(name => existsSync(resolve(pkgDir, name))))
    return true
  const pkgJsonPath = resolve(pkgDir, 'package.json')
  if (!existsSync(pkgJsonPath))
    return false
  try {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'))
    return Boolean(pkg?.scripts?.lint)
  }
  catch {
    return false
  }
}

function resolveLintWorkspace(root, relPath) {
  const parts = relPath.split('/')
  if (parts.length >= 3 && (parts[0] === 'apps' || parts[0] === 'packages')) {
    const pkgRelDir = `${parts[0]}/${parts[1]}`
    const pkgAbsDir = resolve(root, pkgRelDir)
    if (packageHasLintTarget(pkgAbsDir)) {
      return {
        cwd: pkgAbsDir,
        file: posix.relative(pkgRelDir, relPath),
      }
    }
  }
  return {
    cwd: root,
    file: relPath,
  }
}

function main() {
  const root = process.cwd()
  const argv = process.argv.slice(2)
  const filesIndex = argv.indexOf('--files')
  const { base, eslintArgs } = parseCliArgs(filesIndex < 0 ? argv : argv.slice(0, filesIndex))
  const candidates = new Set(filesIndex < 0
    ? collectStatusFiles(root)
    : argv.slice(filesIndex + 1).map(file => relative(root, resolve(root, file))))
  if (base) {
    for (const file of collectBaseDiffFiles(root, base))
      candidates.add(file)
  }

  const groups = new Map()
  for (const relPath of candidates) {
    const normalized = relPath.replaceAll('\\', '/')
    if (filesIndex < 0 && !isLintableRepoPath(root, normalized))
      continue
    const target = resolveLintWorkspace(root, normalized)
    const list = groups.get(target.cwd) ?? []
    list.push(target.file)
    groups.set(target.cwd, list)
  }

  if (groups.size === 0) {
    process.stdout.write('没有需要检查的变更文件\n')
    return
  }

  const oxlintConfig = resolve(root, '.oxlintrc.json')
  const oxlintFlags = []
  if (eslintArgs.includes('--fix'))
    oxlintFlags.push('--fix')
  if (eslintArgs.includes('--quiet'))
    oxlintFlags.push('--quiet')

  let exitCode = 0
  for (const [cwd, files] of groups) {
    const oxlintFiles = files.filter(file => OXLINT_EXTENSIONS.has(extname(file).toLowerCase()))
    if (oxlintFiles.length > 0) {
      const oxArgs = [
        'exec',
        'oxlint',
        '--config',
        oxlintConfig,
        '--no-error-on-unmatched-pattern',
        ...oxlintFlags,
        '--',
        ...oxlintFiles,
      ]
      const oxResult = spawnSync('pnpm', oxArgs, { cwd, stdio: 'inherit' })
      if (oxResult.error)
        throw oxResult.error
      const oxStatus = oxResult.status ?? 1
      if (oxStatus !== 0)
        exitCode = oxStatus
    }

    const args = [
      'exec',
      'eslint',
      '--cache',
      '--cache-location',
      CACHE_LOCATION,
      ...eslintArgs,
      '--',
      ...files,
    ]
    const result = spawnSync('pnpm', args, { cwd, stdio: 'inherit' })
    if (result.error)
      throw result.error
    const status = result.status ?? 1
    if (status !== 0)
      exitCode = status
  }

  process.exitCode = exitCode
}

main()
