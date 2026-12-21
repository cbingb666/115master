import process from 'node:process'
import { ThePornDBError } from '@115master/movie-source'
import { createMovieSourceClient } from '@115master/movie-source/service'
import { readLocalEnv } from './local-env.mjs'

const errors = { unauthorized: 'UNAUTHORIZED', invalid: 'UPSTREAM_INVALID', unreachable: 'UPSTREAM_UNREACHABLE' }

async function run() {
  const hash = process.argv[2]?.toLowerCase()
  if (process.argv.length > 3 || (hash !== undefined && !/^[\da-f]{16}$/.test(hash)))
    return { error: 'INVALID_OSHASH' }

  const { THEPORNDB_API_KEY: apiKey } = readLocalEnv(['THEPORNDB_API_KEY'])
  if (!apiKey)
    return { error: 'MISSING_API_KEY' }

  const client = createMovieSourceClient('ThePornDB', { apiKey }, fetch)
  const { signal } = new AbortController()
  if (!hash) {
    const status = await client.testConnection(signal)
    return status === 'connected' ? { status } : { error: errors[status] }
  }

  const movie = await client.findMovieByOshash(hash, signal)
  if (!movie)
    return { status: 'not_found' }

  const url = movie.provider.detailUrl ?? ''
  return url.includes(apiKey) ? { error: 'UPSTREAM_INVALID' } : { status: 'matched', url }
}

const result = await run().catch(error => ({
  error: error instanceof ThePornDBError ? errors[error.code] : 'UPSTREAM_INVALID',
}))
process.stdout.write(`${JSON.stringify(result)}\n`)
if (result.error)
  process.exitCode = 1
