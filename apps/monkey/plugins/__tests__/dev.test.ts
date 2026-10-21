import * as childProcess from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createSocket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { createServer } from 'vite'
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
  it('gives separate detached worktrees different default ports', () => {
    const first = devConfig()
    vi.mocked(process.cwd).mockReturnValue('/workspace/second/apps/monkey')
    const second = devConfig()

    expect(first.server.port).not.toBe(second.server.port)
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
    expect(devConfig().userscript.name).toBe('115Master-codex-fix')
  })

  it('honors an explicit port without silently switching it', () => {
    expect(devConfig('5260').server).toMatchObject({
      host: '127.0.0.1',
      port: 5260,
      strictPort: true,
    })
  })

  it('starts on an available port and reports its URL when the default is occupied', async () => {
    const root = await mkdtemp(join(tmpdir(), '115master-dev-'))
    const socket = createSocket()

    try {
      socket.listen(0, '127.0.0.1')
      await once(socket, 'listening')
      const address = socket.address()
      if (!address || typeof address === 'string')
        throw new Error('Expected a TCP listener')

      const server = await createServer({
        configFile: false,
        envFile: false,
        root,
        logLevel: 'silent',
        optimizeDeps: { noDiscovery: true, include: [] },
        server: { ...devConfig().server, port: address.port, watch: null, hmr: false },
      })

      try {
        await server.listen()
        const url = server.resolvedUrls?.local[0]
        if (!url)
          throw new Error('Expected the listening server URL')

        expect(new URL(url).port).not.toBe(String(address.port))
        expect((await fetch(url)).status).toBe(404)
      }
      finally {
        await server.close()
      }
    }
    finally {
      if (socket.listening)
        await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
      await rm(root, { recursive: true, force: true })
    }
  })
})
