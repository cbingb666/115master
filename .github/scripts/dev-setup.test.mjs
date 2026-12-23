import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { PassThrough, Writable } from 'node:stream'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { buildHelpText, CREDENTIAL_REGISTRY, runDevSetup } from '../../scripts/dev-setup.ts'

function createBufferWriter() {
  let content = ''
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      content += String(chunk)
      callback()
    },
  })
  return { stream, text: () => content }
}

function createInput(content, isTTY = false) {
  const stream = new PassThrough()
  stream.isTTY = isTTY
  stream.end(content)
  return stream
}

async function startMockServers(t) {
  const state = {
    stashKey: 'fake-stash-valid',
    stashMode: 'ok',
    stashRequests: [],
    tpdbKey: 'fake-tpdb-valid',
    tpdbMode: 'ok',
    tpdbRequests: [],
    tmdbKey: 'fake-tmdb-valid',
    tmdbMode: 'ok',
    tmdbRequests: [],
  }

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req)
      chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')

    if (req.url === '/graphql') {
      state.stashRequests.push({ method: req.method, apiKey: req.headers.apikey, body })
      if (state.stashMode === '500') {
        res.writeHead(500).end('error')
        return
      }
      if (req.headers.apikey !== state.stashKey) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ errors: [{ message: 'denied' }] }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        data: { me: { id: 'fake-user', __typename: 'User' } },
      }))
      return
    }

    if (req.url === '/auth/user') {
      state.tpdbRequests.push({ method: req.method, authorization: req.headers.authorization })
      if (state.tpdbMode === 'invalid') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: {} }))
        return
      }
      if (state.tpdbMode === '500') {
        res.writeHead(500).end('down')
        return
      }
      if (req.headers.authorization !== `Bearer ${state.tpdbKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'Unauthenticated' }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { id: 42 } }))
      return
    }

    if (req.url === '/3/authentication') {
      state.tmdbRequests.push({ method: req.method, authorization: req.headers.authorization })
      if (state.tmdbMode === 'invalid') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ success: false }))
        return
      }
      if (state.tmdbMode === '500') {
        res.writeHead(500).end('down')
        return
      }
      if (req.headers.authorization !== `Bearer ${state.tmdbKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ success: false }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ success: true }))
      return
    }

    res.writeHead(404).end('not found')
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })

  const origin = `http://127.0.0.1:${server.address().port}`
  return { origin, state }
}

test('registry drives --help, --status, and rejects secrets passed via argv', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), '115master-dev-setup-help-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  assert.deepEqual(CREDENTIAL_REGISTRY.map(item => item.id), ['cookie', 'stashdb', 'theporndb', 'tmdb'])
  const help = buildHelpText()
  for (const item of CREDENTIAL_REGISTRY) {
    assert(help.includes(item.id))
    assert(help.includes(item.purpose))
  }

  const outHelp = createBufferWriter()
  const errHelp = createBufferWriter()
  const helpCode = await runDevSetup({ args: ['--help'], output: outHelp.stream, errorOutput: errHelp.stream })
  assert.equal(helpCode, 0)
  assert.equal(outHelp.text(), help)

  /** Reject extra positional secret in argv without echoing it. */
  const secretArg = 'SECRET_SHOULD_NEVER_BE_ECHOED_ARGV'
  const outArgv = createBufferWriter()
  const errArgv = createBufferWriter()
  const argvCode = await runDevSetup({
    args: ['tmdb', secretArg],
    env: { XDG_CONFIG_HOME: dir },
    input: createInput(''),
    output: outArgv.stream,
    errorOutput: errArgv.stream,
  })
  assert.equal(argvCode, 1)
  assert(errArgv.text().includes('INVALID_ARGUMENTS'))
  assert(!errArgv.text().includes(secretArg))
  assert(!outArgv.text().includes(secretArg))
})

test('non-TTY stdin setup verifies all 4 items, merges atomically into credentials.env, and supports --status and --check', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), '115master-dev-setup-stdin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const xdg = join(dir, 'xdg')
  const { origin, state } = await startMockServers(t)
  const stashEndpoint = `${origin}/graphql`

  const cookieSecret = 'FAKE_UID_111_NO_ECHO'
  const cookieOut = createBufferWriter()
  const cookieErr = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['cookie'],
    env: { XDG_CONFIG_HOME: xdg },
    input: createInput(`Cookie: ignored=x; UID=${cookieSecret}; CID=FAKE_CID_222\n`),
    output: cookieOut.stream,
    errorOutput: cookieErr.stream,
  }), 0)
  assert(cookieOut.text().includes('playwright:115-debug:setup'))
  assert(!cookieOut.text().includes(cookieSecret))
  assert(!cookieErr.text().includes(cookieSecret))

  /** Failed StashDB verification must NOT touch credentials.env or echo secret. */
  const badStashKey = 'FAKE_BAD_STASH_KEY_999'
  const badStashOut = createBufferWriter()
  const badStashErr = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['stashdb'],
    env: { XDG_CONFIG_HOME: xdg },
    input: createInput(JSON.stringify({ endpoint: stashEndpoint, apiKey: badStashKey })),
    output: badStashOut.stream,
    errorOutput: badStashErr.stream,
  }), 1)
  assert(badStashErr.text().includes('UNAUTHORIZED'))
  assert(!badStashErr.text().includes(badStashKey))

  /** Valid StashDB, ThePornDB (with Bearer prefix stripped), and TMDB (with Bearer prefix stripped). */
  const stashOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['stashdb'],
    env: { XDG_CONFIG_HOME: xdg },
    input: createInput(`${stashEndpoint}\n${state.stashKey}\n`),
    output: stashOut.stream,
    errorOutput: createBufferWriter().stream,
  }), 0)
  assert(stashOut.text().includes('pnpm --silent stashdb'))
  assert(!stashOut.text().includes(state.stashKey))

  const tpdbOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['theporndb'],
    env: { XDG_CONFIG_HOME: xdg },
    input: createInput(`Bearer ${state.tpdbKey}\n`),
    output: tpdbOut.stream,
    errorOutput: createBufferWriter().stream,
    thePornDBOrigin: origin,
  }), 0)
  assert(tpdbOut.text().includes('pnpm --silent theporndb'))
  assert(!tpdbOut.text().includes(state.tpdbKey))

  const tmdbOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['tmdb'],
    env: { XDG_CONFIG_HOME: xdg },
    input: createInput(`Bearer ${state.tmdbKey}\n`),
    output: tmdbOut.stream,
    errorOutput: createBufferWriter().stream,
    tmdbOrigin: origin,
  }), 0)
  assert(tmdbOut.text().includes('TMDB'))
  assert(!tmdbOut.text().includes(state.tmdbKey))

  /** Verify single merged file with 0700/0600 permissions and all 5 keys preserved. */
  const credsPath = join(xdg, '115master', 'credentials.env')
  const raw = await readFile(credsPath, 'utf8')
  assert(raw.includes(`MASTER_115_COOKIE='UID=${cookieSecret}; CID=FAKE_CID_222'`))
  assert(raw.includes(`STASHDB_ENDPOINT='${stashEndpoint}'`))
  assert(raw.includes(`STASHDB_API_KEY='${state.stashKey}'`))
  assert(raw.includes(`THEPORNDB_API_KEY='${state.tpdbKey}'`))
  assert(raw.includes(`TMDB_API_KEY='${state.tmdbKey}'`))
  if (process.platform !== 'win32') {
    assert.equal((await stat(join(xdg, '115master'))).mode & 0o777, 0o700)
    assert.equal((await stat(credsPath)).mode & 0o777, 0o600)
  }

  /** --status --json reports every item and source without exposing secrets. */
  const statusOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['--status', '--json'],
    env: { XDG_CONFIG_HOME: xdg, TMDB_API_KEY: 'env-override-tmdb-secret' },
    output: statusOut.stream,
    errorOutput: createBufferWriter().stream,
  }), 0)
  const statusJson = JSON.parse(statusOut.text())
  assert.equal(statusJson.fileStatus, 'ok')
  assert.deepEqual(
    statusJson.items.map(item => [item.id, item.status, item.source]),
    [
      ['cookie', 'configured', 'file'],
      ['stashdb', 'configured', 'file'],
      ['theporndb', 'configured', 'file'],
      ['tmdb', 'configured', 'env'],
    ],
  )
  for (const secret of [cookieSecret, state.stashKey, state.tpdbKey, state.tmdbKey, 'env-override-tmdb-secret'])
    assert(!statusOut.text().includes(secret))

  /** --check --json verifies all 4 configured items. */
  const checkOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['--check', '--json'],
    env: { XDG_CONFIG_HOME: xdg },
    output: checkOut.stream,
    errorOutput: createBufferWriter().stream,
    thePornDBOrigin: origin,
    tmdbOrigin: origin,
  }), 0)
  const checkJson = JSON.parse(checkOut.text())
  assert.equal(checkJson.ok, true)
  assert.deepEqual(checkJson.results.map(r => [r.id, r.status]), [
    ['cookie', 'passed'],
    ['stashdb', 'passed'],
    ['theporndb', 'passed'],
    ['tmdb', 'passed'],
  ])

  // --check fails when TMDB returns invalid / unauthorized or StashDB env endpoint lacks key.
  state.tmdbMode = 'invalid'
  const invalidCheckOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['--check', '--json', 'tmdb'],
    env: { XDG_CONFIG_HOME: xdg },
    output: invalidCheckOut.stream,
    errorOutput: createBufferWriter().stream,
    tmdbOrigin: origin,
  }), 1)
  assert.equal(JSON.parse(invalidCheckOut.text()).results[0].code, 'UPSTREAM_INVALID')
  state.tmdbMode = 'ok'

  const mismatchOut = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['--check', '--json', 'stashdb'],
    env: { XDG_CONFIG_HOME: xdg, STASHDB_ENDPOINT: stashEndpoint },
    output: mismatchOut.stream,
    errorOutput: createBufferWriter().stream,
  }), 1)
  assert.equal(JSON.parse(mismatchOut.text()).results[0].code, 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY')

  /** Rejects expired Cookie JSON in --check and stdin setup. */
  const expiredOut = createBufferWriter()
  const expiredErr = createBufferWriter()
  assert.equal(await runDevSetup({
    args: ['cookie', '--file', join(dir, 'expired.env')],
    env: {},
    nowSeconds: 1_700_000_000,
    input: createInput(JSON.stringify([
      { name: 'UID', value: 'old-u', domain: '.115.com', expirationDate: 1_699_999_000 },
    ])),
    output: expiredOut.stream,
    errorOutput: expiredErr.stream,
  }), 1)
  assert(expiredErr.text().includes('COOKIE_EXPIRED'))

  // --status flags insecure 0644 file.
  if (process.platform !== 'win32') {
    await chmod(credsPath, 0o644)
    const insecureOut = createBufferWriter()
    assert.equal(await runDevSetup({
      args: ['--status', '--json'],
      env: { XDG_CONFIG_HOME: xdg },
      output: insecureOut.stream,
      errorOutput: createBufferWriter().stream,
    }), 0)
    assert.equal(JSON.parse(insecureOut.text()).fileStatus, 'insecure')
  }
})

test('interactive TTY menu displays status, supports retry on failure without echoing secrets, and saves atomically', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), '115master-dev-setup-tty-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const targetFile = join(dir, 'credentials.env')
  const { origin, state } = await startMockServers(t)

  const wrongToken = 'FAKE_WRONG_TMDB_SECRET'
  const out = createBufferWriter()
  const err = createBufferWriter()
  /** Choose 4 (tmdb) -> wrong token -> r (retry) -> valid token -> q (quit) */
  const ttyInput = createInput(`4\n${wrongToken}\nr\n${state.tmdbKey}\nq\n`, true)

  const code = await runDevSetup({
    args: ['--file', targetFile],
    env: {},
    input: ttyInput,
    output: out.stream,
    errorOutput: err.stream,
    tmdbOrigin: origin,
  })
  assert.equal(code, 0)
  assert(out.text().includes('配置后能做什么'))
  assert(out.text().includes('去哪里获取'))
  assert(out.text().includes('已保存 TMDB API Read Access Token'))
  assert(err.text().includes('UNAUTHORIZED'))
  // Neither wrong nor valid secret should ever be echoed to output or errorOutput.
  assert(!out.text().includes(wrongToken))
  assert(!err.text().includes(wrongToken))
  assert(!out.text().includes(state.tmdbKey))
  assert(!err.text().includes(state.tmdbKey))

  const saved = await readFile(targetFile, 'utf8')
  assert.equal(saved, `TMDB_API_KEY='${state.tmdbKey}'\n`)
})

test('runs standalone via `node scripts/dev-setup.ts` without node_modules or prior build', async (t) => {
  const cloneDir = await mkdtemp(join(tmpdir(), '115master-no-node-modules-'))
  t.after(() => rm(cloneDir, { recursive: true, force: true }))

  await mkdir(join(cloneDir, 'scripts'), { recursive: true })
  await mkdir(join(cloneDir, 'packages/node-runtime/src'), { recursive: true })
  await copyFile(new URL('../../package.json', import.meta.url), join(cloneDir, 'package.json'))
  await copyFile(new URL('../../scripts/dev-setup.ts', import.meta.url), join(cloneDir, 'scripts/dev-setup.ts'))
  await copyFile(
    new URL('../../packages/node-runtime/src/credentials.ts', import.meta.url),
    join(cloneDir, 'packages/node-runtime/src/credentials.ts'),
  )

  const xdg = join(cloneDir, 'xdg')
  const env = { PATH: process.env.PATH, HOME: cloneDir, USERPROFILE: cloneDir, XDG_CONFIG_HOME: xdg }

  const helpRes = spawnSync(process.execPath, ['scripts/dev-setup.ts', '--help'], {
    cwd: cloneDir,
    env,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(helpRes.status, 0, helpRes.stderr)
  assert(helpRes.stdout.includes('tmdb'))

  const saveRes = spawnSync(process.execPath, ['scripts/dev-setup.ts', 'cookie'], {
    cwd: cloneDir,
    env,
    input: 'UID=standalone-uid; CID=standalone-cid\n',
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(saveRes.status, 0, saveRes.stderr)

  const statusRes = spawnSync(process.execPath, ['scripts/dev-setup.ts', '--status', '--json'], {
    cwd: cloneDir,
    env,
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(statusRes.status, 0, statusRes.stderr)
  const parsed = JSON.parse(statusRes.stdout)
  assert.equal(parsed.items.find(i => i.id === 'cookie')?.status, 'configured')
  assert(!statusRes.stdout.includes('standalone-uid'))
})
