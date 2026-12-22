import type { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFileLockLeaderGuard } from './leaderGuard.ts'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), '115master-leader-guard-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('createFileLockLeaderGuard', () => {
  it('writes lock metadata on acquire and cleans up lock directory on release', async () => {
    const dir = await makeTempDir()
    const lockPath = join(dir, 'writer.lock')
    const guard = createFileLockLeaderGuard({ lockPath, retryIntervalMs: 5 })
    const controller = new AbortController()

    let grantedSignal: AbortSignal | undefined
    let releaseHolder: (() => void) | undefined
    const granted = new Promise<void>((resolve) => {
      releaseHolder = guard.acquireLeader('media-library:writer', controller.signal, (leaderSignal) => {
        grantedSignal = leaderSignal
        resolve()
      })
    })

    await granted
    expect(grantedSignal?.aborted).toBe(false)

    const meta = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8')) as {
      pid: number
      ownerId: string
      lockKey: string
      acquiredAtMs: number
      heartbeatAtMs: number
    }
    expect(meta.pid).toBe(process.pid)
    expect(meta.lockKey).toBe('media-library:writer')
    expect(meta.ownerId.length).toBeGreaterThan(0)
    expect(meta.acquiredAtMs).toBeGreaterThan(0)

    releaseHolder?.()
    expect(grantedSignal?.aborted).toBe(true)

    await vi.waitFor(async () => {
      await expect(stat(lockPath)).rejects.toThrow()
    })
  })

  it('serializes dual instances within the same process and honors AbortSignal cancellation', async () => {
    const dir = await makeTempDir()
    const lockPath = join(dir, 'shared.lock')
    const guardA = createFileLockLeaderGuard({ lockPath, retryIntervalMs: 5 })
    const guardB = createFileLockLeaderGuard({ lockPath, retryIntervalMs: 5 })
    const guardCancelled = createFileLockLeaderGuard({ lockPath, retryIntervalMs: 5 })

    const events: string[] = []
    const controllerA = new AbortController()
    const controllerB = new AbortController()
    const controllerCancelled = new AbortController()

    let releaseA: (() => void) | undefined
    const grantedA = new Promise<void>((resolve) => {
      releaseA = guardA.acquireLeader('k1', controllerA.signal, () => {
        events.push('A-granted')
        resolve()
      })
    })
    await grantedA

    let cancelledGranted = false
    guardCancelled.acquireLeader('k1', controllerCancelled.signal, () => {
      cancelledGranted = true
    })

    let releaseB: (() => void) | undefined
    const grantedB = new Promise<void>((resolve) => {
      releaseB = guardB.acquireLeader('k1', controllerB.signal, () => {
        events.push('B-granted')
        resolve()
      })
    })

    // Cancel the third contender before A releases.
    controllerCancelled.abort(new Error('cancelled while waiting'))

    // While A holds the lock, B has not been granted yet.
    expect(events).toEqual(['A-granted'])

    releaseA?.()
    await grantedB
    expect(events).toEqual(['A-granted', 'B-granted'])
    expect(cancelledGranted).toBe(false)

    releaseB?.()
    await vi.waitFor(async () => {
      await expect(stat(lockPath)).rejects.toThrow()
    })
  })

  it('recovers from dead-process lock and stale timeout lock', async () => {
    const dir = await makeTempDir()

    /** 1) Dead process lock: spawn an immediate-exit child to get a guaranteed dead PID. */
    const deadChild = spawn(process.execPath, ['-e', 'process.exit(0)'])
    const deadPid = deadChild.pid!
    await new Promise<void>((resolve, reject) => {
      deadChild.once('exit', () => resolve())
      deadChild.once('error', reject)
    })

    const deadLockPath = join(dir, 'dead.lock')
    await mkdir(deadLockPath, { recursive: true })
    await writeFile(join(deadLockPath, 'owner.json'), JSON.stringify({
      pid: deadPid,
      ownerId: `${deadPid}-dead`,
      lockKey: 'test',
      acquiredAtMs: Date.now(),
      heartbeatAtMs: Date.now(),
    }))

    const guard1 = createFileLockLeaderGuard({ lockPath: deadLockPath, staleMs: 60_000, retryIntervalMs: 5 })
    const c1 = new AbortController()
    let release1: (() => void) | undefined
    await new Promise<void>((resolve) => {
      release1 = guard1.acquireLeader('test', c1.signal, () => resolve())
    })
    const recoveredMeta = JSON.parse(await readFile(join(deadLockPath, 'owner.json'), 'utf8')) as { pid: number }
    expect(recoveredMeta.pid).toBe(process.pid)
    release1?.()

    /** 2) Stale timeout lock held by live PID with expired heartbeat timestamp. */
    const staleLockPath = join(dir, 'stale.lock')
    await mkdir(staleLockPath, { recursive: true })
    await writeFile(join(staleLockPath, 'owner.json'), JSON.stringify({
      pid: process.pid,
      ownerId: `${process.pid}-old`,
      lockKey: 'test',
      acquiredAtMs: 1_000,
      heartbeatAtMs: 1_000,
    }))

    const guard2 = createFileLockLeaderGuard({
      lockPath: staleLockPath,
      staleMs: 500,
      retryIntervalMs: 5,
      now: () => 2_000,
    })
    const c2 = new AbortController()
    let release2: (() => void) | undefined
    await new Promise<void>((resolve) => {
      release2 = guard2.acquireLeader('test', c2.signal, () => resolve())
    })
    const newMeta = JSON.parse(await readFile(join(staleLockPath, 'owner.json'), 'utf8')) as { ownerId: string }
    expect(newMeta.ownerId).not.toBe(`${process.pid}-old`)
    release2?.()
    await vi.waitFor(async () => {
      await expect(stat(staleLockPath)).rejects.toThrow()
    })
  })

  it('enforces mutual exclusion across two independent OS child processes', async () => {
    const dir = await makeTempDir()
    const lockPath = join(dir, 'cross-process.lock')
    const guardModuleUrl = pathToFileURL(join(import.meta.dirname, 'leaderGuard.ts')).href

    const workerScript = `
      import { createFileLockLeaderGuard } from ${JSON.stringify(guardModuleUrl)};
      const guard = createFileLockLeaderGuard({ lockPath: ${JSON.stringify(lockPath)}, retryIntervalMs: 5 });
      const controller = new AbortController();
      const release = guard.acquireLeader('cross-proc', controller.signal, () => {
        process.stdout.write('LOCKED\\n');
      });
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        if (chunk.includes('RELEASE')) {
          release();
          setTimeout(() => process.exit(0), 20);
        }
      });
    `

    const childA = spawn(process.execPath, ['--input-type=module', '-e', workerScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let childB: ReturnType<typeof spawn> | undefined

    const waitLine = (child: ReturnType<typeof spawn>, expected: string) =>
      new Promise<void>((resolve, reject) => {
        let buf = ''
        const onData = (chunk: Buffer) => {
          buf += chunk.toString('utf8')
          if (buf.includes(expected)) {
            child.stdout?.off('data', onData)
            resolve()
          }
        }
        child.stdout?.on('data', onData)
        child.once('error', reject)
        child.once('exit', (code) => {
          if (!buf.includes(expected))
            reject(new Error(`Child exited (${code}) before "${expected}"`))
        })
      })

    const waitExit = (child: ReturnType<typeof spawn>) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>(resolve => child.once('exit', () => resolve()))

    try {
      const childAExit = waitExit(childA)
      await waitLine(childA, 'LOCKED')
      /** Confirm child A owns the lock metadata before spawning child B. */
      const metaA = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8')) as { pid: number }
      expect(metaA.pid).toBe(childA.pid)

      childB = spawn(process.execPath, ['--input-type=module', '-e', workerScript], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      const childBExit = waitExit(childB)
      let childBLocked = false
      const childBLockedPromise = waitLine(childB, 'LOCKED').then(() => {
        childBLocked = true
      })

      expect(childBLocked).toBe(false)

      // Release child A and verify child B acquires cleanly.
      childA.stdin?.write('RELEASE\n')
      await childBLockedPromise
      const metaB = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8')) as { pid: number }
      expect(metaB.pid).toBe(childB.pid)

      childB.stdin?.write('RELEASE\n')
      await Promise.all([childAExit, childBExit])
    }
    finally {
      childA.kill()
      childB?.kill()
    }
  })

  it('prevents dual-leader TOCTOU across 10 rounds of dual-process concurrent dead-lock recovery', async () => {
    const dir = await makeTempDir()
    const guardModuleUrl = pathToFileURL(join(import.meta.dirname, 'leaderGuard.ts')).href

    /** Spawn a guaranteed dead PID for pre-seeding stale locks. */
    const deadChild = spawn(process.execPath, ['-e', 'process.exit(0)'])
    const deadPid = deadChild.pid!
    await new Promise<void>((resolve, reject) => {
      deadChild.once('exit', () => resolve())
      deadChild.once('error', reject)
    })

    const racerScript = `
      import { readFile } from 'node:fs/promises';
      import { join } from 'node:path';
      import { createFileLockLeaderGuard } from ${JSON.stringify(guardModuleUrl)};

      const label = process.argv[1];
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          if (line === 'QUIT') {
            process.exit(0);
          }
          const [cmd, roundStr, lockPath] = line.split(' ');
          if (cmd === 'ROUND') {
            const guard = createFileLockLeaderGuard({ lockPath, staleMs: 60_000, retryIntervalMs: 2 });
            const controller = new AbortController();
            let releaseFn;
            releaseFn = guard.acquireLeader('race-' + roundStr, controller.signal, async (leaderSignal) => {
              process.stdout.write('ACQUIRED ' + roundStr + ' ' + label + ' ' + process.pid + '\\n');
              await new Promise(r => setTimeout(r, 20));
              let ownerPid = -1;
              try {
                const meta = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8'));
                ownerPid = meta.pid;
              } catch {}
              const ok = !leaderSignal.aborted && ownerPid === process.pid;
              releaseFn();
              process.stdout.write('RELEASED ' + roundStr + ' ' + label + ' ' + (ok ? 'OK' : 'CORRUPT:' + ownerPid) + '\\n');
            });
          }
        }
      });
    `

    const procA = spawn(process.execPath, ['--input-type=module', '-e', racerScript, 'A'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const procB = spawn(process.execPath, ['--input-type=module', '-e', racerScript, 'B'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const roundEvents = new Map<number, string[]>()
    const roundResolvers = new Map<number, () => void>()

    const attachReader = (child: ReturnType<typeof spawn>) => {
      let lineBuf = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        lineBuf += chunk.toString('utf8')
        let nl = lineBuf.indexOf('\n')
        while (nl >= 0) {
          const line = lineBuf.slice(0, nl).trim()
          lineBuf = lineBuf.slice(nl + 1)
          if (line) {
            const parts = line.split(' ')
            const round = Number(parts[1])
            const list = roundEvents.get(round) ?? []
            list.push(line)
            roundEvents.set(round, list)
            if (list.length === 4)
              roundResolvers.get(round)?.()
          }
          nl = lineBuf.indexOf('\n')
        }
      })
    }

    attachReader(procA)
    attachReader(procB)

    const rounds = 10
    try {
      for (let r = 0; r < rounds; r += 1) {
        const lockPath = join(dir, `race-${r}.lock`)
        await mkdir(lockPath, { recursive: true })
        await writeFile(join(lockPath, 'owner.json'), JSON.stringify({
          pid: deadPid,
          ownerId: `${deadPid}-stale-${r}`,
          lockKey: `race-${r}`,
          acquiredAtMs: Date.now() - 10_000,
          heartbeatAtMs: Date.now() - 10_000,
        }))

        const done = new Promise<void>((resolve) => {
          roundResolvers.set(r, resolve)
        })

        /** Trigger both OS processes on the same tick to contend for stale lock recovery. */
        const cmd = `ROUND ${r} ${lockPath}\n`
        procA.stdin?.write(cmd)
        procB.stdin?.write(cmd)
        await done

        const events = roundEvents.get(r) ?? []
        expect(events).toHaveLength(4)

        /** Verify strict mutual exclusion: active count never exceeds 1 and ownership stays intact. */
        let active = 0
        for (const ev of events) {
          if (ev.startsWith('ACQUIRED ')) {
            active += 1
            expect(active).toBe(1)
          }
          else if (ev.startsWith('RELEASED ')) {
            expect(ev.endsWith(' OK')).toBe(true)
            active -= 1
            expect(active).toBe(0)
          }
        }
        expect(active).toBe(0)
      }
    }
    finally {
      procA.stdin?.write('QUIT\n')
      procB.stdin?.write('QUIT\n')
      procA.kill()
      procB.kill()
    }
  })

  it('refreshes heartbeat faster than staleMs when staleMs < 50 and cleans abort listener on non-conflict errors', async () => {
    const dir = await makeTempDir()

    /** 1) Small staleMs (< 50ms): heartbeat keeps refreshing so leader does not expire prematurely. */
    const fastLockPath = join(dir, 'fast-heartbeat.lock')
    const guardA = createFileLockLeaderGuard({ lockPath: fastLockPath, staleMs: 30, retryIntervalMs: 5 })
    const cA = new AbortController()
    let releaseA: (() => void) | undefined
    await new Promise<void>((resolve) => {
      releaseA = guardA.acquireLeader('fast', cA.signal, () => resolve())
    })
    const initialMeta = JSON.parse(await readFile(join(fastLockPath, 'owner.json'), 'utf8')) as { heartbeatAtMs: number }
    await vi.waitFor(async () => {
      const updated = JSON.parse(await readFile(join(fastLockPath, 'owner.json'), 'utf8')) as { heartbeatAtMs: number }
      expect(updated.heartbeatAtMs).toBeGreaterThan(initialMeta.heartbeatAtMs)
    })
    releaseA?.()
    await vi.waitFor(async () => {
      await expect(stat(fastLockPath)).rejects.toThrow()
    })

    /** 2) Non-conflict mkdir error (parent is a regular file -> ENOTDIR) removes abort listener. */
    const blockingFile = join(dir, 'not-a-dir')
    await writeFile(blockingFile, 'x')
    const badLockPath = join(blockingFile, 'child.lock')
    const guardBad = createFileLockLeaderGuard({ lockPath: badLockPath, retryIntervalMs: 5 })
    const cBad = new AbortController()
    const removeSpy = vi.spyOn(cBad.signal, 'removeEventListener')
    guardBad.acquireLeader('bad', cBad.signal, () => {})
    await vi.waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
    })
  })
})
