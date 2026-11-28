import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const storybookProjects = [
  { name: 'storybook-light', theme: 'light', mode: 'default' },
  { name: 'storybook-dark', theme: 'dark', mode: 'default' },
  { name: 'storybook-reduced-motion', theme: 'light', mode: 'reduced-motion' },
  { name: 'storybook-mobile', theme: 'light', mode: 'mobile' },
] as const

export type StorybookProject = (typeof storybookProjects)[number]

export function getStorybookProjects(env: NodeJS.ProcessEnv = process.env): readonly StorybookProject[] {
  return env.VITEST_STORYBOOK === 'true'
    ? storybookProjects.slice(0, 1)
    : storybookProjects
}

function resolveVitestBin(): string {
  const require = createRequire(import.meta.url)
  const packageJsonPath = require.resolve('vitest/package.json')
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
    bin?: string | Record<string, string>
  }
  const relativeBin = typeof packageJson.bin === 'string'
    ? packageJson.bin
    : packageJson.bin?.vitest
  if (!relativeBin)
    throw new Error('Cannot resolve vitest binary from vitest/package.json')
  return resolve(dirname(packageJsonPath), relativeBin)
}

function shouldPassthroughDirectly(args: readonly string[]): boolean {
  return args.some(arg =>
    arg === '--project'
    || arg.startsWith('--project=')
    || arg === '-p'
    || arg.startsWith('-p=')
    || arg === '--help'
    || arg === '-h'
    || arg === '--version'
    || arg === '-v',
  )
}

function runVitest(vitestBin: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [vitestBin, 'run', ...args], {
    stdio: 'inherit',
  })
  if (result.error)
    throw result.error
  if (result.signal)
    process.kill(process.pid, result.signal)
  return result.status ?? 1
}

function main() {
  const extraArgs = process.argv.slice(2)
  const vitestBin = resolveVitestBin()

  if (shouldPassthroughDirectly(extraArgs)) {
    process.exitCode = runVitest(vitestBin, extraArgs)
    return
  }

  const projectFilters = process.env.VITEST_STORYBOOK === 'true'
    ? ['storybook:*']
    : storybookProjects.map(project => project.name)
  const failedProjects: string[] = []
  let exitCode = 0

  for (const projectFilter of projectFilters) {
    const status = runVitest(vitestBin, [`--project=${projectFilter}`, ...extraArgs])
    if (status !== 0) {
      failedProjects.push(projectFilter)
      exitCode ||= status
    }
  }

  if (failedProjects.length > 0) {
    console.error(`Storybook test projects failed: ${failedProjects.join(', ')}`)
    process.exitCode = exitCode
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
