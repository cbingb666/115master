import { rmdir } from 'node:fs/promises'
import process from 'node:process'

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    return !hasCode(error, 'ESRCH')
  }
}

export async function removeEmptyLock(path: string): Promise<void> {
  try {
    await rmdir(path)
  }
  catch (error) {
    if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTEMPTY') && !hasCode(error, 'EEXIST'))
      throw error
  }
}
