import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { MASTER_115_COOKIE_ENV } from './cookieEnv.ts'
import {
  BLOCKED_LIVE_DEBUG_COMMANDS,
  buildPlaywrightCliInvocation,
  DebugCliError,
  defaultSessionName,
  parseDebugCliArgs,
  resolvePlaywrightCliBinary,
  runDebugCli,
} from './debugCli.ts'
import {
  buildPlaywrightCliConfig,
  MASTER_115_DEBUG_MANAGER_ENV,
  resolveManagerPaths,
  writeConfigAtomic,
} from './scriptManagers.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-debug-cli-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

function createBufferWritable() {
  let content = ''
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      content += String(chunk)
      callback()
    },
  })
  return {
    stream,
    read: () => content,
  }
}

describe('debugCli', () => {
  it('selects default scriptcat or overrides via --manager and MASTER_115_DEBUG_MANAGER', () => {
    const def = parseDebugCliArgs(['open', 'https://115.com/web/lixian/master/#/drive'], {})
    expect(def.manager).toBe('scriptcat')
    expect(def.subcommand).toBe('open')

    const fromEnv = parseDebugCliArgs(['snapshot'], { [MASTER_115_DEBUG_MANAGER_ENV]: 'tampermonkey' })
    expect(fromEnv.manager).toBe('tampermonkey')

    const fromFlag = parseDebugCliArgs(
      ['--manager', 'violentmonkey-mv3', 'snapshot'],
      { [MASTER_115_DEBUG_MANAGER_ENV]: 'tampermonkey' },
    )
    expect(fromFlag.manager).toBe('violentmonkey-mv3')

    const fromEquals = parseDebugCliArgs(['--manager=custom-1', 'close'], {})
    expect(fromEquals.manager).toBe('custom-1')

    expect(() => parseDebugCliArgs(['--manager', '../bad', 'open'], {})).toThrow(DebugCliError)
  })

  it('defaults session to 115-live-<manager> unless caller sets -s/--session or PLAYWRIGHT_CLI_SESSION', () => {
    const parsed = parseDebugCliArgs(['--manager', 'tampermonkey', 'snapshot'], {})
    const invocation = buildPlaywrightCliInvocation(parsed, { env: {} })
    expect(defaultSessionName('tampermonkey')).toBe('115-live-tampermonkey')
    expect(invocation.args).toEqual(['-s=115-live-tampermonkey', 'snapshot'])
    expect(invocation.shouldSyncConfig).toBe(false)

    const withExplicitShort = buildPlaywrightCliInvocation(
      parseDebugCliArgs(['-s=custom-sess', 'snapshot'], {}),
      { env: {} },
    )
    expect(withExplicitShort.args).toEqual(['-s=custom-sess', 'snapshot'])

    const withExplicitLong = buildPlaywrightCliInvocation(
      parseDebugCliArgs(['--session', 'custom-sess', 'snapshot'], {}),
      { env: {} },
    )
    expect(withExplicitLong.args).toEqual(['--session', 'custom-sess', 'snapshot'])

    const withEnvSession = buildPlaywrightCliInvocation(
      parseDebugCliArgs(['snapshot'], { PLAYWRIGHT_CLI_SESSION: 'env-sess' }),
      { env: { PLAYWRIGHT_CLI_SESSION: 'env-sess' } },
    )
    expect(withEnvSession.args).toEqual(['snapshot'])
  })

  it('rejects cookie, state-save, request-headers, request, and tracing-start commands even after flags', () => {
    expect([...BLOCKED_LIVE_DEBUG_COMMANDS].sort()).toEqual([
      'cookie-get',
      'cookie-list',
      'cookie-set',
      'request',
      'request-headers',
      'state-save',
      'tracing-start',
    ])

    for (const cmd of BLOCKED_LIVE_DEBUG_COMMANDS) {
      expect(() => parseDebugCliArgs([cmd], {})).toThrow(DebugCliError)
      expect(() => parseDebugCliArgs(['--manager', 'scriptcat', '-s=foo', cmd, 'extra'], {})).toThrow(DebugCliError)
      expect(() => parseDebugCliArgs(['--session', 'foo', '--json', cmd], {})).toThrow(DebugCliError)
    }

    for (const cmd of ['state-save', 'request-headers', 'request']) {
      try {
        parseDebugCliArgs([cmd, 'arg'], {})
        expect.unreachable(`Expected ${cmd} to be blocked`)
      }
      catch (error) {
        expect(error).toBeInstanceOf(DebugCliError)
        expect((error as DebugCliError).code).toBe('BLOCKED_COMMAND')
      }
    }
  })

  it('stops consuming wrapper flags after the subcommand so find --manager and find --list-managers pass through intact', () => {
    const findManager = parseDebugCliArgs(['find', '--manager', 'foo'], {})
    expect(findManager.mode).toBe('command')
    expect(findManager.manager).toBe('scriptcat')
    expect(findManager.subcommand).toBe('find')
    expect(findManager.forwardedArgs).toEqual(['find', '--manager', 'foo'])

    const findList = parseDebugCliArgs(['find', '--list-managers'], {})
    expect(findList.mode).toBe('command')
    expect(findList.subcommand).toBe('find')
    expect(findList.forwardedArgs).toEqual(['find', '--list-managers'])

    const scopedFind = parseDebugCliArgs(['--manager', 'tampermonkey', 'find', '--manager', 'foo'], {})
    expect(scopedFind.manager).toBe('tampermonkey')
    expect(scopedFind.forwardedArgs).toEqual(['find', '--manager', 'foo'])
  })

  it('forwards --help open and open --help to native playwright-cli with shouldSyncConfig=false even when unconfigured', async () => {
    expect(parseDebugCliArgs([], {}).mode).toBe('help')
    expect(parseDebugCliArgs(['--help'], {}).mode).toBe('help')
    expect(parseDebugCliArgs(['-h'], {}).mode).toBe('help')
    expect(parseDebugCliArgs(['--manager', 'scriptcat', '--help'], {}).mode).toBe('help')

    const helpBeforeSubcommand = parseDebugCliArgs(['--help', 'open'], {})
    expect(helpBeforeSubcommand.mode).toBe('command')
    expect(helpBeforeSubcommand.subcommand).toBe('open')
    expect(helpBeforeSubcommand.hasHelpFlag).toBe(true)
    expect(helpBeforeSubcommand.forwardedArgs).toEqual(['--help', 'open'])

    const helpBeforeInv = buildPlaywrightCliInvocation(helpBeforeSubcommand, { env: {} })
    expect(helpBeforeInv.shouldSyncConfig).toBe(false)
    expect(helpBeforeInv.args).toEqual(['-s=115-live-scriptcat', '--help', 'open'])

    const helpAfterSubcommand = parseDebugCliArgs(['open', '--help'], {})
    expect(helpAfterSubcommand.mode).toBe('command')
    expect(helpAfterSubcommand.subcommand).toBe('open')
    expect(helpAfterSubcommand.hasHelpFlag).toBe(true)
    expect(helpAfterSubcommand.forwardedArgs).toEqual(['open', '--help'])

    const helpAfterInv = buildPlaywrightCliInvocation(helpAfterSubcommand, { env: {} })
    expect(helpAfterInv.shouldSyncConfig).toBe(false)
    expect(helpAfterInv.args).toEqual(['-s=115-live-scriptcat', 'open', '--help'])

    const root = await makeTempDir()
    const fakeBin = join(root, 'playwright-cli')
    await writeFile(fakeBin, '#!/bin/sh\nexit 0\n')
    const spawnSpy = vi.fn(async () => 0)
    const errBuf = createBufferWritable()
    const code = await runDebugCli({
      argv: ['--cache-dir', root, '--manager', 'unconfigured-mgr', 'open', '--help'],
      env: {},
      binaryPath: fakeBin,
      output: createBufferWritable().stream,
      errorOutput: errBuf.stream,
      spawnCommand: spawnSpy,
    })
    expect(code).toBe(0)
    expect(errBuf.read()).toBe('')
    expect(spawnSpy).toHaveBeenCalledWith(
      fakeBin,
      ['-s=115-live-unconfigured-mgr', 'open', '--help'],
      { NO_UPDATE_NOTIFIER: '1' },
    )
  })

  it('resolves local node_modules/.bin/playwright-cli without external skill paths', () => {
    const binary = resolvePlaywrightCliBinary('/repo/packages/playwright115', 'linux')
    expect(binary).toBe('/repo/packages/playwright115/node_modules/.bin/playwright-cli')
    expect(binary).not.toContain('.codex/skills')

    const winBinary = resolvePlaywrightCliBinary('/repo/packages/playwright115', 'win32')
    expect(winBinary).toBe('/repo/packages/playwright115/node_modules/.bin/playwright-cli.cmd')
  })

  it('syncs initPage to current worktree before open, strips secret env vars, and lists managers', async () => {
    const root = await makeTempDir()
    const fakeBin = join(root, 'playwright-cli')
    await writeFile(fakeBin, '#!/bin/sh\nexit 0\n')

    const oldInitPage = '/old-deleted-worktree/packages/playwright115/src/initLiveCookies.cjs'
    const currentInitPage = '/current-worktree/packages/playwright115/src/initLiveCookies.cjs'
    const paths = resolveManagerPaths({
      manager: 'scriptcat',
      cacheDir: root,
      initPagePath: oldInitPage,
    })
    await writeConfigAtomic(paths.configPath, buildPlaywrightCliConfig(paths, '/opt/chrome'))

    const listOut = createBufferWritable()
    const listErr = createBufferWritable()
    const listCode = await runDebugCli({
      argv: ['--cache-dir', root, '--list-managers'],
      env: {},
      output: listOut.stream,
      errorOutput: listErr.stream,
    })
    expect(listCode).toBe(0)
    const listed = JSON.parse(listOut.read()) as { defaultManager: string, managers: { name: string }[] }
    expect(listed.defaultManager).toBe('scriptcat')
    expect(listed.managers.map(item => item.name)).toEqual(['scriptcat'])

    const spawnSpy = vi.fn(async () => 0)
    const openOut = createBufferWritable()
    const openErr = createBufferWritable()
    const openCode = await runDebugCli({
      argv: ['--cache-dir', root, 'open', 'https://115.com/web/lixian/master/#/drive'],
      env: {
        PATH: '/usr/bin',
        [MASTER_115_COOKIE_ENV]: 'UID=secret',
        DEBUG: 'pw:api',
      },
      initPagePath: currentInitPage,
      binaryPath: fakeBin,
      output: openOut.stream,
      errorOutput: openErr.stream,
      spawnCommand: spawnSpy,
    })
    expect(openCode).toBe(0)
    expect(openErr.read()).toBe('')
    expect(spawnSpy).toHaveBeenCalledWith(
      fakeBin,
      ['-s=115-live-scriptcat', 'open', 'https://115.com/web/lixian/master/#/drive', '--config', paths.configPath],
      { PATH: '/usr/bin', NO_UPDATE_NOTIFIER: '1' },
    )

    const syncedConfig = JSON.parse(await readFile(paths.configPath, 'utf8')) as { browser: { initPage: string[] } }
    expect(syncedConfig.browser.initPage).toEqual([currentInitPage])

    const missingErr = createBufferWritable()
    const missingCode = await runDebugCli({
      argv: ['--cache-dir', root, '--manager', 'tampermonkey', 'open', 'https://115.com/web/lixian/master/#/drive'],
      env: {},
      initPagePath: currentInitPage,
      binaryPath: fakeBin,
      output: createBufferWritable().stream,
      errorOutput: missingErr.stream,
      spawnCommand: spawnSpy,
    })
    expect(missingCode).toBe(1)
    expect(missingErr.read()).toContain('tampermonkey')
    expect(missingErr.read()).toContain('playwright:115-debug:setup')
    expect(spawnSpy).toHaveBeenCalledTimes(1)

    const blockedErr = createBufferWritable()
    const blockedCode = await runDebugCli({
      argv: ['--cache-dir', root, 'cookie-list'],
      env: {},
      binaryPath: fakeBin,
      output: createBufferWritable().stream,
      errorOutput: blockedErr.stream,
      spawnCommand: spawnSpy,
    })
    expect(blockedCode).toBe(1)
    expect(blockedErr.read()).toContain('cookie-list')
    expect(spawnSpy).toHaveBeenCalledTimes(1)
  })
})
