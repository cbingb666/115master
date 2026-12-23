import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'

const fakeKey = 'fake-stashdb-test-key'

function run(script, env, input, args) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script, ...args], { cwd: dirname(script), env, timeout: 5000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(error)
        return
      }
      resolve({ code: error?.code ?? 0, stdout, stderr })
    })
    child.stdin.end(input)
  })
}

async function writeSecretFile(path, content, mode = 0o600) {
  await writeFile(path, content, { mode })
  if (process.platform !== 'win32')
    await chmod(path, mode)
}

test('StashDB CLI reads unified credentials.env, validates stdin, and forwards GraphQL directly', { timeout: 30_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'stashdb-test-'))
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
      contentType: req.headers['content-type'],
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
  const origin = `http://127.0.0.1:${fake.address().port}`
  const endpoint = `${origin}/fake-stashdb-graphql`
  const defaultEndpoint = `${origin}/default`
  const query = { query: 'query { me { id } }' }

  const scripts = join(directory, 'scripts')
  await mkdir(scripts)
  await copyFile(new URL('../../scripts/stashdb.mjs', import.meta.url), join(scripts, 'stashdb.mjs'))

  const movieSourceDir = join(directory, 'node_modules/@115master/movie-source')
  await mkdir(movieSourceDir, { recursive: true })
  await writeFile(join(movieSourceDir, 'package.json'), JSON.stringify({
    name: '@115master/movie-source',
    type: 'module',
    exports: { '.': './index.js' },
  }))
  await writeFile(join(movieSourceDir, 'index.js'), `export const DEFAULT_STASHDB_ENDPOINT = '${defaultEndpoint}'\n`)

  const nodeRuntimePkg = join(directory, 'packages/node-runtime')
  await mkdir(join(nodeRuntimePkg, 'src'), { recursive: true })
  await writeFile(join(nodeRuntimePkg, 'package.json'), JSON.stringify({
    name: '@115master/node-runtime',
    type: 'module',
    exports: { './credentials': './src/credentials.ts' },
  }))
  await copyFile(
    new URL('../../packages/node-runtime/src/credentials.ts', import.meta.url),
    join(nodeRuntimePkg, 'src/credentials.ts'),
  )
  await symlink(nodeRuntimePkg, join(directory, 'node_modules/@115master/node-runtime'), 'dir')

  const cliScript = join(scripts, 'stashdb.mjs')
  const xdgDir = join(directory, 'xdg')
  await mkdir(join(xdgDir, '115master'), { recursive: true })
  const file = join(xdgDir, '115master', 'credentials.env')
  await writeSecretFile(file, `STASHDB_ENDPOINT='${endpoint}'\nSTASHDB_API_KEY='${fakeKey}'\n`)

  async function check(operation, expected, env = {}, args = []) {
    const input = typeof operation === 'string' || Buffer.isBuffer(operation) ? operation : JSON.stringify(operation)
    const result = await run(cliScript, { XDG_CONFIG_HOME: xdgDir, HOME: directory, ...env }, input, args)
    assert.equal(result.code, expected.errors ? 1 : 0)
    assert.equal(result.stderr, '')
    assert.deepEqual(JSON.parse(result.stdout), expected)
    assert(!result.stdout.includes(fakeKey))
    assert(!result.stdout.includes(origin))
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
      contentType: 'application/json',
      body: JSON.stringify(operation),
    })))
  })

  await t.test('rejects malformed stdin and extra arguments before reading configuration or forwarding', async () => {
    const invalid = { data: null, errors: [{ code: 'INVALID_REQUEST' }] }
    for (const input of [
      '{',
      Buffer.from('{"query":"\xFF"}', 'latin1'),
      [query],
      { query: ' ' },
      { query: 'x'.repeat(64 * 1024) },
      { ...query, endpoint: defaultEndpoint },
      { ...query, headers: { ApiKey: 'fake-replacement' } },
      { ...query, extensions: {} },
      { ...query, variables: [] },
      { ...query, operationName: 12 },
    ]) {
      await check(input, invalid)
    }
    await check(query, invalid, {}, ['--endpoint', defaultEndpoint])
    await check({}, invalid, { STASHDB_API_KEY: '' })
    assert.equal(requests.length, 0)
  })

  await t.test('preserves numeric IDs in GraphQL variables without rounding', async () => {
    const input = '{"query":"query Lookup($id: ID!) { item(id: $id) { id } }","variables":{"id":9007199254740993}}'
    upstream.body = JSON.stringify({ data: { item: null } })
    await check(input, { data: { item: null } })
    assert.equal(requests.at(-1).body, input)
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
    })
  })

  await t.test('uses fixed codes for upstream failures and refuses redirects', async () => {
    for (const [status, body, code] of [
      [401, fakeKey, 'UNAUTHORIZED'],
      [403, endpoint, 'UNAUTHORIZED'],
      [500, fakeKey, 'UPSTREAM_UNREACHABLE'],
      [200, `not JSON: ${fakeKey} ${endpoint}`, 'UPSTREAM_INVALID'],
      [200, '{"data":[]}', 'UPSTREAM_INVALID'],
      [200, JSON.stringify({ data: { large: 'x'.repeat(4 * 1024 * 1024) } }), 'UPSTREAM_INVALID'],
      [400, JSON.stringify({ errors: [{ message: fakeKey }] }), 'GRAPHQL_ERROR'],
      [422, JSON.stringify({ errors: [{ message: endpoint }] }), 'GRAPHQL_ERROR'],
    ]) {
      upstream = { status, body }
      await check(query, { data: null, errors: [{ code }] })
    }

    upstream = { status: 307, headers: { Location: redirected }, body: fakeKey }
    await check(query, { data: null, errors: [{ code: 'UPSTREAM_UNREACHABLE' }] })
    assert(!requests.some(req => req.path === redirected))
  })

  await t.test('rejects an endpoint override without its own key and invalid configuration', async () => {
    const before = requests.length
    for (const env of [
      { STASHDB_ENDPOINT: defaultEndpoint },
      { STASHDB_ENDPOINT: '' },
      { STASHDB_ENDPOINT: 'invalid', STASHDB_API_KEY: fakeKey },
      { STASHDB_ENDPOINT: 'http://[::1]/graphql', STASHDB_API_KEY: fakeKey },
      { STASHDB_ENDPOINT: endpoint.replace('://', '://fake-user:fake-password@'), STASHDB_API_KEY: fakeKey },
      { STASHDB_API_KEY: 'fake\nkey' },
    ]) {
      await check(query, { data: null, errors: [{ code: 'INVALID_CONFIG' }] }, env)
    }
    assert.equal(requests.length, before)
  })

  await t.test('prefers process values, supports MASTER_115_CREDENTIALS_FILE, and uses default for empty endpoint', async () => {
    const expected = { data: { me: null } }
    upstream = { status: 200, body: JSON.stringify(expected) }
    const key = 'fake-process-key'
    const before = requests.length
    await check(query, expected, { STASHDB_API_KEY: key })
    await check(query, expected, { STASHDB_ENDPOINT: `${origin}/override`, STASHDB_API_KEY: key })
    await writeSecretFile(file, `STASHDB_ENDPOINT=\nSTASHDB_API_KEY='${fakeKey}'\n`)
    await check(query, expected)

    const customFile = join(directory, 'custom-creds.env')
    await writeSecretFile(customFile, `STASHDB_ENDPOINT='${origin}/from-custom'\nSTASHDB_API_KEY='custom-file-key'\n`)
    await check(query, expected, { MASTER_115_CREDENTIALS_FILE: customFile })

    assert.deepEqual(requests.slice(before).map(req => [req.path, req.apiKey]), [
      ['/fake-stashdb-graphql', key],
      ['/override', key],
      ['/default', fakeKey],
      ['/from-custom', 'custom-file-key'],
    ])
  })

  await t.test('fails closed for missing/empty keys, insecure permissions, symlinks, and unreadable credentials file', async () => {
    const before = requests.length
    const missing = { data: null, errors: [{ code: 'MISSING_API_KEY' }] }
    await check(query, missing, { STASHDB_API_KEY: ' ' })

    if (process.platform !== 'win32') {
      await chmod(file, 0o644)
      await check(query, { data: null, errors: [{ code: 'INVALID_CONFIG' }] })
      await chmod(file, 0o600)

      const linkFile = join(directory, 'link.env')
      await symlink(file, linkFile)
      await check(query, { data: null, errors: [{ code: 'INVALID_CONFIG' }] }, { MASTER_115_CREDENTIALS_FILE: linkFile })
    }

    await rm(file)
    await check(query, missing)
    await mkdir(file)
    await check(query, { data: null, errors: [{ code: 'INVALID_CONFIG' }] }, { STASHDB_API_KEY: fakeKey })
    assert.equal(requests.length, before)
  })
})
