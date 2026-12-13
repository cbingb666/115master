import { Buffer } from 'node:buffer'
import { request } from 'node:http'
import { isAbsolute } from 'node:path'
import process from 'node:process'

const requestLimit = 64 * 1024
const responseLimit = 4 * 1024 * 1024
const errorCodes = new Set([
  'INVALID_REQUEST',
  'UNAUTHORIZED',
  'UPSTREAM_UNREACHABLE',
  'UPSTREAM_INVALID',
  'GRAPHQL_ERROR',
])

function failure(code) {
  return { data: null, errors: [{ code }] }
}

async function readBody(stream, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limit)
      throw new Error('Body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function forward(socketPath, body) {
  if (!socketPath || !isAbsolute(socketPath))
    throw new Error('Missing or invalid socket path')

  const response = await new Promise((resolve, reject) => {
    const outgoing = request({
      socketPath,
      method: 'POST',
      path: '/graphql',
      agent: false,
      signal: AbortSignal.timeout(12_000),
      headers: { 'Host': 'localhost', 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, resolve)
    outgoing.on('error', reject)
    outgoing.end(body)
  })
  if ((response.statusCode !== 200 && response.statusCode !== 400)
    || response.headers['content-type'] !== 'application/json') {
    response.destroy()
    throw new Error('Unexpected bridge response')
  }

  const result = JSON.parse(await readBody(response, responseLimit))
  if (!result || (result.data !== null
    && (typeof result.data !== 'object' || Array.isArray(result.data)))) {
    throw new Error('Invalid GraphQL data')
  }

  if (result.errors !== undefined) {
    const code = result.errors?.[0]?.code
    if (!Array.isArray(result.errors) || result.errors.length !== 1 || !errorCodes.has(code))
      throw new Error('Invalid error code')
    return { data: result.data, errors: [{ code }] }
  }
  if (response.statusCode !== 200)
    throw new Error('Expected a bridge error')
  return { data: result.data }
}

async function main() {
  let body
  try {
    if (process.argv.length !== 2)
      throw new Error('Expected JSON on stdin')
    body = await readBody(process.stdin, requestLimit)
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  }
  catch {
    return failure('INVALID_REQUEST')
  }

  const socketPath = process.env.STASHDB_SOCKET
  return forward(socketPath, body).catch(() => failure('BRIDGE_UNAVAILABLE'))
}

const result = await main()
process.stdout.write(`${JSON.stringify(result)}\n`)
if (result.errors)
  process.exitCode = 1
