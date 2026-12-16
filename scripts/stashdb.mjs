import { Buffer } from 'node:buffer'
import process from 'node:process'
import { DEFAULT_STASHDB_CONFIG } from '../apps/monkey/src/preferences/stashDB.ts'
import { readLocalEnv } from './local-env.mjs'

const requestLimit = 64 * 1024
const responseLimit = 4 * 1024 * 1024
const requestFields = new Set(['query', 'variables', 'operationName'])

function readConfig() {
  if (process.env.STASHDB_ENDPOINT !== undefined && process.env.STASHDB_API_KEY === undefined)
    throw new Error('Endpoint override requires an API key')

  const env = readLocalEnv(['STASHDB_ENDPOINT', 'STASHDB_API_KEY'])
  if (!Object.hasOwn(env, 'STASHDB_API_KEY'))
    throw new Error('Unreadable local configuration')
  const apiKey = env.STASHDB_API_KEY
  if (!apiKey)
    return null

  const endpoint = env.STASHDB_ENDPOINT || DEFAULT_STASHDB_CONFIG.endpoint
  const authority = /^https?:\/\/([^/?#\\\s]+)/i.exec(endpoint)?.[1]
  if (!authority || authority.includes('@'))
    throw new Error('Invalid endpoint')

  const url = new URL(endpoint)
  const localHttp = url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password)
    throw new Error('Invalid endpoint')

  const headers = new Headers({ 'Content-Type': 'application/json', 'ApiKey': apiKey })
  return { url, headers, secrets: [endpoint, url.href, apiKey] }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function readText(stream, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limit)
      throw new Error('Body too large')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

function validOperation(operation) {
  return isObject(operation)
    && Object.keys(operation).every(field => requestFields.has(field))
    && typeof operation.query === 'string'
    && Boolean(operation.query.trim())
    && (operation.variables === undefined || isObject(operation.variables))
    && (operation.operationName === undefined
      || (typeof operation.operationName === 'string' && Boolean(operation.operationName.trim())))
}

function redactCredentials(value, secrets) {
  const containsSecret = text => secrets.some(secret => text.includes(secret))
  if (typeof value === 'string')
    return containsSecret(value) ? null : value
  if (Array.isArray(value))
    return value.map(item => redactCredentials(item, secrets))
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value)
      .filter(([name]) => !containsSecret(name))
      .map(([name, item]) => [name, redactCredentials(item, secrets)]))
  }
  return value
}

function failure(code) {
  return { data: null, errors: [{ code }] }
}

async function queryStashDB({ url, headers, secrets }, body) {
  const signal = AbortSignal.timeout(10_000)
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      credentials: 'omit',
      redirect: 'error',
      signal,
    })
  }
  catch {
    return failure('UPSTREAM_UNREACHABLE')
  }

  if (!response.ok && response.status !== 400 && response.status !== 422) {
    await response.body?.cancel().catch(() => {})
    return failure(response.status === 401 || response.status === 403 ? 'UNAUTHORIZED' : 'UPSTREAM_UNREACHABLE')
  }

  try {
    const payload = JSON.parse(await readText(response.body, responseLimit))
    if (!isObject(payload)
      || (payload.data != null && !isObject(payload.data))
      || (payload.errors !== undefined && (!Array.isArray(payload.errors) || !payload.errors.every(isObject)))
      || ((payload.data === undefined || !response.ok) && !payload.errors?.length)) {
      return failure('UPSTREAM_INVALID')
    }

    const data = redactCredentials(payload.data ?? null, secrets)
    return payload.errors?.length ? { data, errors: [{ code: 'GRAPHQL_ERROR' }] } : { data }
  }
  catch {
    return failure(signal.aborted ? 'UPSTREAM_UNREACHABLE' : 'UPSTREAM_INVALID')
  }
}

async function main() {
  let body
  try {
    if (process.argv.length !== 2)
      return failure('INVALID_REQUEST')
    body = await readText(process.stdin, requestLimit)
    if (!validOperation(JSON.parse(body)))
      return failure('INVALID_REQUEST')
  }
  catch {
    return failure('INVALID_REQUEST')
  }

  let config
  try {
    config = readConfig()
  }
  catch {
    return failure('INVALID_CONFIG')
  }
  return config ? queryStashDB(config, body) : failure('MISSING_API_KEY')
}

const result = await main()
process.stdout.write(`${JSON.stringify(result)}\n`)
if (result.errors)
  process.exitCode = 1
