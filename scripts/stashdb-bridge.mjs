import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { isAbsolute } from 'node:path'
import process from 'node:process'
import { DEFAULT_STASHDB_CONFIG } from '../apps/monkey/src/preferences/stashDB.ts'
import { readLocalEnv } from './local-env.mjs'

const requestLimit = 64 * 1024
const responseLimit = 4 * 1024 * 1024
const requestFields = new Set(['query', 'variables', 'operationName'])

function readConfig() {
  const { STASHDB_ENDPOINT, STASHDB_API_KEY: apiKey } = readLocalEnv(['STASHDB_ENDPOINT', 'STASHDB_API_KEY'])
  const endpoint = STASHDB_ENDPOINT || DEFAULT_STASHDB_CONFIG.endpoint
  const socketPath = process.env.STASHDB_SOCKET
  const authority = /^https?:\/\/([^/?#\\\s]+)/i.exec(endpoint)?.[1]
  if (!apiKey || !socketPath || !isAbsolute(socketPath) || !authority || authority.includes('@'))
    throw new Error('Missing or invalid bridge configuration')

  const url = new URL(endpoint)
  const localHttp = url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password)
    throw new Error('Invalid endpoint')

  const headers = new Headers({ 'Content-Type': 'application/json', 'ApiKey': apiKey })
  return { url, headers, socketPath, secrets: [endpoint, url.href, apiKey] }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function readJson(stream, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limit)
      throw new Error('Body too large')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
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

async function queryStashDB({ url, headers, secrets }, operation) {
  const signal = AbortSignal.timeout(10_000)
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(operation),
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
    const payload = await readJson(response.body, responseLimit)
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

function reply(response, status, result) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Connection': 'close',
    'Content-Type': 'application/json',
  }).end(JSON.stringify(result))
}

function start(config) {
  const server = createServer({ joinDuplicateHeaders: true }, async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/graphql'
      || request.headers.host !== 'localhost' || request.headers.origin !== undefined
      || request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json'
      || Number(request.headers['content-length']) > requestLimit) {
      reply(response, 400, failure('INVALID_REQUEST'))
      return
    }

    const operation = await readJson(request.iterator({ destroyOnReturn: false }), requestLimit).catch(() => null)
    if (!validOperation(operation)) {
      reply(response, 400, failure('INVALID_REQUEST'))
      return
    }

    reply(response, 200, await queryStashDB(config, operation))
  })

  function stop() {
    server.close()
    server.closeAllConnections()
  }

  process.umask(0o117)
  server.once('error', () => {
    process.stderr.write('StashDB bridge unavailable\n')
    process.exitCode = 1
  })
  server.listen(config.socketPath, () => {
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    process.stdout.write('StashDB bridge ready\n')
  })
}

try {
  start(readConfig())
}
catch {
  process.stderr.write('StashDB bridge configuration invalid\n')
  process.exitCode = 1
}
