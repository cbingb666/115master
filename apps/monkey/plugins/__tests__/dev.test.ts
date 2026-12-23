import * as childProcess from 'node:child_process'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { devConfig } from '../dev'

vi.mock('node:child_process', { spy: true })

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(process, 'cwd').mockReturnValue('/workspace/first/apps/monkey')
  vi.mocked(childProcess.spawnSync).mockReturnValue({
    pid: 0,
    output: [],
    stdout: 'HEAD\n',
    stderr: '',
    status: 0,
    signal: null,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('devConfig', () => {
  it('listens on all IPv4 interfaces for LAN access', () => {
    expect(devConfig().server.host).toBe('0.0.0.0')
  })

  it('gives separate detached worktrees different default ports', () => {
    const first = devConfig()
    vi.mocked(process.cwd).mockReturnValue('/workspace/second/apps/monkey')
    const second = devConfig()

    expect(first.server.port).not.toBe(second.server.port)
    expect(first.server.strictPort).toBe(false)
  })

  it('names detached worktrees distinctly and consistently', () => {
    const first = devConfig().userscript.name
    expect(devConfig().userscript.name).toBe(first)
    expect(devConfig('5260').userscript.name).toBe(first)
    expect(first).toMatch(/^115M-head-[a-f0-9]{8}$/)

    vi.mocked(process.cwd).mockReturnValue('/workspace/second/apps/monkey')
    expect(devConfig().userscript.name).not.toBe(first)
  })

  it('keeps the worktree port when a branch is created', () => {
    const detached = devConfig()
    vi.mocked(childProcess.spawnSync).mockReturnValue({
      pid: 0,
      output: [],
      stdout: 'codex/fix\n',
      stderr: '',
      status: 0,
      signal: null,
    })

    expect(devConfig().server.port).toBe(detached.server.port)
    expect(devConfig().userscript.name).toBe('115M-codex-fix')
  })

  it('keeps branch naming for a branch named head', () => {
    vi.mocked(childProcess.spawnSync).mockReturnValue({
      pid: 0,
      output: [],
      stdout: 'head\n',
      stderr: '',
      status: 0,
      signal: null,
    })

    expect(devConfig().userscript.name).toBe('115M-head')
  })

  it('uses the short name when Git detection fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(childProcess.spawnSync).mockReturnValue({
      pid: 0,
      output: [],
      stdout: '',
      stderr: 'git error',
      status: 1,
      signal: null,
    })

    expect(devConfig().userscript.name).toBe('115M')
  })

  it('honors an explicit port without silently switching it', () => {
    expect(devConfig('5260').server).toMatchObject({
      host: '0.0.0.0',
      port: 5260,
      strictPort: true,
    })
  })

  it('honors an explicit dev script name override across branches', () => {
    expect(devConfig('5247', '115M-live').userscript.name).toBe('115M-live')

    vi.stubEnv('MONKEY_DEV_NAME', '115M-live')
    try {
      expect(devConfig('5247').userscript.name).toBe('115M-live')
    }
    finally {
      vi.unstubAllEnvs()
    }
  })
})
