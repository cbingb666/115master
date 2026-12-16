import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { DEFAULT_STASHDB_CONFIG } from '../../apps/monkey/src/preferences/stashDB.ts'

const cliScript = fileURLToPath(new URL('../../scripts/stashdb.mjs', import.meta.url))
const fakeKey = 'fake-stashdb-test-key'

function run(script, env, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script], { cwd: dirname(script), env, timeout: 5000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(error)
        return
      }
      resolve({ code: error?.code ?? 0, stdout, stderr })
    })
    child.stdin.end(input)
  })
}

function post(socketPath, { method = 'POST', path = '/graphql', headers, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      socketPath,
      method,
      path,
      agent: false,
      headers: { 'Host': 'localhost', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers },
      signal: AbortSignal.timeout(5000),
    }, async (response) => {
      try {
        const chunks = []
        for await (const chunk of response)
          chunks.push(chunk)
        resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks)) })
      }
      catch (error) {
        reject(error)
      }
    })
    outgoing.on('error', reject)
    outgoing.end(body)
  })
}

test('the root template pre-fills the player default and leaves both keys empty', async () => {
  const template = parseEnv(await readFile(new URL('../../.env.example', import.meta.url), 'utf8'))
  assert.ok(template.STASHDB_ENDPOINT && template.STASHDB_ENDPOINT === DEFAULT_STASHDB_CONFIG.endpoint)
  assert.ok(template.STASHDB_API_KEY === '' && template.THEPORNDB_API_KEY === '')
})

test('StashDB bridge validates local requests and forwards GraphQL over a private socket', {
  skip: process.platform === 'win32',
  timeout: 30_000,
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'stashdb-test-'))
  const socketPath = join(directory, 'bridge.sock')
  const cliEnv = { STASHDB_SOCKET: socketPath }
  const requests = []
  const redirected = '/redirect-destination'
  let upstream = { status: 200, body: '{}' }
  const fake = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req)
      chunks.push(chunk)
    requests.push({
      path: req.url,
      method: req.method,
      apiKey: req.headers.apikey,
      body: Buffer.concat(chunks).toString('utf8'),
    })
    res.writeHead(upstream.status, upstream.headers).end(upstream.body)
  })
  t.after(async () => {
    fake.close()
    fake.closeAllConnections()
    await rm(directory, { recursive: true, force: true })
  })
  fake.listen(0, '127.0.0.1')
  await once(fake, 'listening')
  const endpoint = `http://127.0.0.1:${fake.address().port}/fake-stashdb-graphql`
  const query = { query: 'query { me { id } }' }
  const env = { ...cliEnv, STASHDB_ENDPOINT: endpoint, STASHDB_API_KEY: fakeKey }

  const scripts = join(directory, 'scripts')
  await mkdir(scripts)
  for (const file of ['local-env.mjs', 'stashdb-bridge.mjs'])
    await copyFile(new URL(`../../scripts/${file}`, import.meta.url), join(scripts, file))
  const preferences = join(directory, 'apps/monkey/src/preferences')
  await mkdir(preferences, { recursive: true })
  await writeFile(join(preferences, 'stashDB.ts'), `export const DEFAULT_STASHDB_CONFIG = { endpoint: '${endpoint}' }\n`)
  await writeFile(join(directory, '.env.local'), `STASHDB_ENDPOINT=\nSTASHDB_API_KEY=${fakeKey}\nSTASHDB_SOCKET=${socketPath}\n`)
  const bridgeScript = join(scripts, 'stashdb-bridge.mjs')
  const child = spawn(process.execPath, [bridgeScript], { cwd: scripts, env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(child, 'exit')
  t.after(async () => {
    child.kill('SIGTERM')
    await exited
  })
  const readiness = await Promise.race([
    once(child.stdout, 'data').then(([chunk]) => chunk.toString('utf8')),
    exited.then(() => 'bridge exited'),
  ])
  assert.equal(readiness, 'StashDB bridge ready\n')
  assert.equal((await stat(socketPath)).mode & 0o777, 0o660)

  async function check(operation, expected, code = 0) {
    const result = await run(cliScript, cliEnv, JSON.stringify(operation))
    assert.equal(result.code, code)
    assert.equal(result.stderr, '')
    assert.deepEqual(JSON.parse(result.stdout), expected)
    assert(!result.stdout.includes(fakeKey))
    assert(!result.stdout.includes(endpoint))
  }

  await t.test('forwards query and mutation documents, variables and operation names', async () => {
    upstream.body = JSON.stringify({ data: { me: { id: 'fake-user-id' } } })
    await check(query, { data: { me: { id: 'fake-user-id' } } })

    const mutation = {
      query: 'mutation Update($name: String!) { updateDemo(name: $name) { id } }',
      variables: { name: 'Fictional example' },
      operationName: 'Update',
    }
    upstream.body = JSON.stringify({ data: { updateDemo: { id: 'fake-record-id' } } })
    await check(mutation, { data: { updateDemo: { id: 'fake-record-id' } } })
    assert.deepEqual(requests.splice(0), [query, mutation].map(operation => ({
      path: '/fake-stashdb-graphql',
      method: 'POST',
      apiKey: fakeKey,
      body: JSON.stringify(operation),
    })))
  })

  await t.test('rejects invalid HTTP requests and JSON envelopes before forwarding', async () => {
    const body = JSON.stringify(query)
    for (const options of [
      { method: 'GET', body },
      { path: '/graphql?target=elsewhere', body },
      { headers: { Host: 'untrusted.invalid' }, body },
      { headers: { Origin: 'https://untrusted.invalid' }, body },
      { headers: { 'Content-Type': 'text/plain' }, body },
      { headers: { 'Content-Length': 64 * 1024 + 1 } },
      { body: '{' },
      { body: JSON.stringify([query]) },
      { body: JSON.stringify({ ...query, endpoint: 'https://untrusted.invalid/graphql' }) },
      { body: JSON.stringify({ ...query, headers: { ApiKey: 'fake-replacement' } }) },
      { body: JSON.stringify({ ...query, extensions: {} }) },
      { body: JSON.stringify({ ...query, variables: [] }) },
      { body: JSON.stringify({ ...query, operationName: 12 }) },
    ]) {
      assert.deepEqual(await post(socketPath, options), {
        status: 400,
        body: { data: null, errors: [{ code: 'INVALID_REQUEST' }] },
      })
    }
    assert.equal(requests.length, 0)
  })

  await t.test('ignores credentials supplied by the caller', async () => {
    upstream.body = JSON.stringify({ data: { me: null } })
    await post(socketPath, { body: JSON.stringify(query), headers: { ApiKey: 'fake-replacement' } })
    assert.equal(requests.length, 1)
    assert.equal(requests[0].apiKey, fakeKey)
  })

  await t.test('removes upstream credentials and keeps partial GraphQL data', async () => {
    upstream = {
      status: 200,
      headers: { 'X-Fake-Upstream': fakeKey },
      body: JSON.stringify({
        data: { items: [{ id: 'fake-business-id', text: `key: ${fakeKey}`, details: [endpoint], [fakeKey]: 'dropped' }] },
        errors: [{ message: endpoint, extensions: { code: fakeKey } }],
        extensions: { endpoint },
      }),
    }
    await check(query, {
      data: { items: [{ id: 'fake-business-id', text: null, details: [null] }] },
      errors: [{ code: 'GRAPHQL_ERROR' }],
    }, 1)
  })

  await t.test('uses fixed codes for upstream failures and refuses redirects', async () => {
    for (const [status, body, code] of [
      [401, fakeKey, 'UNAUTHORIZED'],
      [403, endpoint, 'UNAUTHORIZED'],
      [500, fakeKey, 'UPSTREAM_UNREACHABLE'],
      [200, `not JSON: ${fakeKey} ${endpoint}`, 'UPSTREAM_INVALID'],
      [400, JSON.stringify({ errors: [{ message: fakeKey }] }), 'GRAPHQL_ERROR'],
    ]) {
      upstream = { status, body }
      await check(query, { data: null, errors: [{ code }] }, 1)
    }

    upstream = { status: 307, headers: { Location: redirected }, body: fakeKey }
    await check(query, { data: null, errors: [{ code: 'UPSTREAM_UNREACHABLE' }] }, 1)
    assert(!requests.some(req => req.path === redirected))
  })

  const invalidInput = await run(cliScript, cliEnv, '{')
  assert.equal(invalidInput.code, 1)
  assert.deepEqual(JSON.parse(invalidInput.stdout), { data: null, errors: [{ code: 'INVALID_REQUEST' }] })

  child.kill('SIGTERM')
  await exited
  await assert.rejects(stat(socketPath), { code: 'ENOENT' })
  await check(query, { data: null, errors: [{ code: 'BRIDGE_UNAVAILABLE' }] }, 1)

  await t.test('requires the socket path in the process environment', async () => {
    assert.deepEqual(await run(bridgeScript, {}), {
      code: 1,
      stdout: '',
      stderr: 'StashDB bridge configuration invalid\n',
    })
  })

  await t.test('refuses to send an environment key to the default when the file is unreadable', async () => {
    const file = join(directory, '.env.local')
    await rm(file)
    await mkdir(file)
    assert.deepEqual(await run(bridgeScript, { ...cliEnv, STASHDB_API_KEY: fakeKey }), {
      code: 1,
      stdout: '',
      stderr: 'StashDB bridge configuration invalid\n',
    })
  })

  await t.test('rejects insecure configuration and preserves an existing socket path', async () => {
    for (const overrides of [
      { STASHDB_API_KEY: '' },
      { STASHDB_ENDPOINT: 'http://fake-stashdb.invalid/graphql' },
      { STASHDB_ENDPOINT: 'https://fake-user:fake-password@fake-stashdb.invalid/graphql' },
      { STASHDB_SOCKET: '' },
      { STASHDB_SOCKET: 'relative.sock' },
    ]) {
      assert.deepEqual(await run(bridgeScript, { ...env, ...overrides }), {
        code: 1,
        stdout: '',
        stderr: 'StashDB bridge configuration invalid\n',
      })
    }
    await writeFile(socketPath, 'fictional marker')
    assert.deepEqual(await run(bridgeScript, env), {
      code: 1,
      stdout: '',
      stderr: 'StashDB bridge unavailable\n',
    })
    assert.equal(await readFile(socketPath, 'utf8'), 'fictional marker')
  })
})
