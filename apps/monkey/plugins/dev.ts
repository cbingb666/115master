import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import process from 'node:process'

function readGitBranch(): string {
  const res = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' })
  if (res.status !== 0)
    throw new Error(res.stderr || `git exited with code ${res.status}`)
  return (res.stdout ?? '').trim() || 'HEAD'
}

function sanitizeBranch(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s\\:?"<>|@#+$=&/]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+/g, '-')
}

function fnv1a32(input: string): number {
  let hash = 0x811C9DC5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function derivePort(directory: string, base = 5180, range = 200): number {
  return base + (fnv1a32(directory) % range)
}

export function detectBranch(): string {
  try {
    const branch = readGitBranch()
    return branch === 'HEAD' ? branch : sanitizeBranch(branch)
  }
  catch (e) {
    console.warn('[monkey-dev] git branch detection failed:', e)
    return ''
  }
}

function devName(branch: string): string {
  if (branch === 'HEAD')
    return `115M-head-${createHash('sha256').update(process.cwd()).digest('hex').slice(0, 8)}`
  return branch ? `115M-${branch}` : '115M'
}

function devServer(branchPort?: string) {
  return {
    host: '0.0.0.0',
    port: branchPort ? Number(branchPort) : derivePort(process.cwd()),
    strictPort: Boolean(branchPort),
  }
}

function logBanner(branch: string, name: string) {
  console.log(`[monkey-dev] branch : ${branch || '(empty)'}`)
  console.log(`[monkey-dev] name   : ${name}`)
}

/**
 * dev 模式配置，返回可直接 spread 到 Vite config 的 partial。
 * 生产构建不调此函数。
 *
 * @param branchPort 可选的手动端口覆盖，来自 env.BRANCH_PORT
 * @param devScriptName 可选的脚本名覆盖，来自 env.MONKEY_DEV_NAME（跨分支复用持久化调试 profile 时使用）
 */
export function devConfig(branchPort?: string, devScriptName = process.env.MONKEY_DEV_NAME) {
  const branch = detectBranch()
  const server = devServer(branchPort)
  const name = devScriptName?.trim() || devName(branch)

  logBanner(branch, name)

  return {
    server,
    userscript: {
      name,
    },
  }
}
