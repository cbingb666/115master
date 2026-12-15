import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'
import { createThePornDBApi, ThePornDBError } from '../apps/monkey/src/utils/thePornDBApi.ts'

const errors = { unauthorized: 'UNAUTHORIZED', invalid: 'UPSTREAM_INVALID', unreachable: 'UPSTREAM_UNREACHABLE' }

async function readApiKey() {
  if (process.env.THEPORNDB_API_KEY !== undefined)
    return process.env.THEPORNDB_API_KEY.trim()

  const path = join(homedir(), '.config', '115master', 'theporndb.env.local')
  const contents = await readFile(path, 'utf8')
  return parseEnv(contents).THEPORNDB_API_KEY?.trim()
}

async function run() {
  const hash = process.argv[2]?.toLowerCase()
  if (process.argv.length > 3 || (hash !== undefined && !/^[\da-f]{16}$/.test(hash)))
    return { error: 'INVALID_OSHASH' }

  const apiKey = await readApiKey().catch(() => undefined)
  if (!apiKey)
    return { error: 'MISSING_API_KEY' }

  const client = createThePornDBApi(apiKey, fetch)
  const { signal } = new AbortController()
  if (!hash) {
    const status = await client.testConnection(signal)
    return status === 'connected' ? { status } : { error: errors[status] }
  }

  const movie = await client.findMovieByOshash(hash, signal)
  if (!movie)
    return { status: 'not_found' }

  const url = movie.provider.detailUrl
  return url.includes(apiKey) ? { error: 'UPSTREAM_INVALID' } : { status: 'matched', url }
}

const result = await run().catch(error => ({
  error: error instanceof ThePornDBError ? errors[error.code] : 'UPSTREAM_INVALID',
}))
process.stdout.write(`${JSON.stringify(result)}\n`)
if (result.error)
  process.exitCode = 1
