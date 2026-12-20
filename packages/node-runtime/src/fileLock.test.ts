import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasCode, isLockConflict, isProcessAlive, removeEmptyLock } from './fileLock.ts'

function codedError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`errno:${code}`), { code })
}

describe('fileLock', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), '115-file-lock-test-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(directory, { recursive: true, force: true })
  })

  it('hasCode distinguishes Error instances with matching errno codes', () => {
    expect(hasCode(codedError('ENOENT'), 'ENOENT')).toBe(true)
    expect(hasCode(codedError('EEXIST'), 'ENOENT')).toBe(false)
    expect(hasCode(new Error('plain'), 'ENOENT')).toBe(false)
    expect(hasCode({ code: 'ENOENT' }, 'ENOENT')).toBe(false)
    expect(hasCode(null, 'ENOENT')).toBe(false)
  })

  it('isLockConflict matches EEXIST, ENOTEMPTY, and EPERM only', () => {
    expect(isLockConflict(codedError('EEXIST'))).toBe(true)
    expect(isLockConflict(codedError('ENOTEMPTY'))).toBe(true)
    expect(isLockConflict(codedError('EPERM'))).toBe(true)
    expect(isLockConflict(codedError('ENOENT'))).toBe(false)
    expect(isLockConflict(codedError('EACCES'))).toBe(false)
    expect(isLockConflict({ code: 'EEXIST' })).toBe(false)
  })

  it('isProcessAlive treats running process and EPERM as alive and ESRCH as dead', () => {
    expect(isProcessAlive(process.pid)).toBe(true)

    const killSpy = vi.spyOn(process, 'kill')
    killSpy.mockImplementationOnce(() => {
      throw codedError('EPERM')
    })
    expect(isProcessAlive(424242)).toBe(true)

    killSpy.mockImplementationOnce(() => {
      throw codedError('ESRCH')
    })
    expect(isProcessAlive(424242)).toBe(false)
  })

  it('removeEmptyLock deletes empty lock directories and tolerates ENOENT and ENOTEMPTY', async () => {
    const emptyLock = join(directory, 'empty.lock')
    await mkdir(emptyLock, { mode: 0o700 })
    await removeEmptyLock(emptyLock)
    await expect(stat(emptyLock)).rejects.toMatchObject({ code: 'ENOENT' })

    await expect(removeEmptyLock(join(directory, 'missing.lock'))).resolves.toBeUndefined()

    const heldLock = join(directory, 'held.lock')
    await mkdir(heldLock, { mode: 0o700 })
    await writeFile(join(heldLock, `${process.pid}-owner`), '', { mode: 0o600 })
    await expect(removeEmptyLock(heldLock)).resolves.toBeUndefined()
    expect((await stat(heldLock)).isDirectory()).toBe(true)

    const regularFile = join(directory, 'not-a-dir')
    await writeFile(regularFile, 'data', { mode: 0o600 })
    await expect(removeEmptyLock(regularFile)).rejects.toMatchObject({ code: 'ENOTDIR' })
  })
})
