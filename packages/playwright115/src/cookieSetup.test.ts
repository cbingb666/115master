import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { describe, expect, it, onTestFinished } from 'vitest'
import { loadLiveCookies } from './cookieEnv.ts'
import { runCookieSetup } from './cookieSetup.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-cookie-setup-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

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

function createInput(content: string, isTTY = false) {
  const stream = new PassThrough() as PassThrough & { isTTY?: boolean }
  stream.isTTY = isTTY
  stream.end(content)
  return stream
}

describe('runCookieSetup', () => {
  it('saves normalized 4-key cookie line from piped Cookie header into 0700 dir / 0600 file without echoing secrets', async () => {
    const dir = await makeTempDir()
    const xdgConfig = join(dir, 'xdg')
    const out = createBufferWriter()
    const err = createBufferWriter()
    const uidSecret = 'DUMMY_UID_NO_ECHO_111'
    const cidSecret = 'DUMMY_CID_NO_ECHO_222'
    const seidSecret = 'DUMMY_SEID_NO_ECHO_333'
    const kidSecret = 'DUMMY_KID_NO_ECHO_444'

    const code = await runCookieSetup({
      args: [],
      env: { XDG_CONFIG_HOME: xdgConfig },
      input: createInput(`Cookie: ignored=drop; SEID=${seidSecret}; UID=${uidSecret}; extra=nope; KID=${kidSecret}; CID=${cidSecret}\n`),
      output: out.stream,
      errorOutput: err.stream,
    })

    expect(code).toBe(0)
    const savedPath = join(xdgConfig, '115master', 'live-cookie.env')
    const fileContent = await readFile(savedPath, 'utf8')
    expect(fileContent).toBe(`MASTER_115_COOKIE='UID=${uidSecret}; CID=${cidSecret}; SEID=${seidSecret}; KID=${kidSecret}'\n`)
    expect(fileContent).not.toContain('ignored')
    expect(fileContent).not.toContain('extra')

    if (process.platform !== 'win32') {
      const dirStat = await stat(join(xdgConfig, '115master'))
      const fileStat = await stat(savedPath)
      expect(dirStat.mode & 0o777).toBe(0o700)
      expect(fileStat.mode & 0o777).toBe(0o600)
    }

    const stdout = out.text()
    const stderr = err.text()
    expect(stdout).toContain(savedPath)
    expect(stdout).toContain('UID, CID, SEID, KID')
    expect(stdout).toContain('pnpm playwright:115-debug:setup')
    for (const secret of [uidSecret, cidSecret, seidSecret, kidSecret]) {
      expect(stdout).not.toContain(secret)
      expect(stderr).not.toContain(secret)
    }

    const loaded = await loadLiveCookies({ env: { XDG_CONFIG_HOME: xdgConfig } })
    expect(loaded).toMatchObject({
      ok: true,
      sourcePath: savedPath,
      cookies: [
        { name: 'UID', value: uidSecret, domain: '.115.com', httpOnly: true, secure: true },
        { name: 'CID', value: cidSecret, domain: '.115.com', httpOnly: true, secure: true },
        { name: 'SEID', value: seidSecret, domain: '.115.com', httpOnly: true, secure: true },
        { name: 'KID', value: kidSecret, domain: '.115.com', httpOnly: true, secure: true },
      ],
    })
  })

  it('supports interactive multi-line Cookie-Editor JSON paste and --file override without echoing secrets', async () => {
    const dir = await makeTempDir()
    const targetFile = join(dir, 'nested', 'custom-cookie.env')
    const out = createBufferWriter()
    const err = createBufferWriter()
    const secret = 'DUMMY_JSON_SECRET_999'

    const jsonPaste = `${JSON.stringify([
      { name: 'UID', value: secret, domain: '.115.com', path: '/' },
      { name: 'UID', value: 'wrong-domain', domain: '.example.com', path: '/' },
      { name: 'OTHER', value: 'dropped', domain: '.115.com', path: '/' },
    ], null, 2)}\n`

    const code = await runCookieSetup({
      args: ['--file', targetFile],
      env: {},
      input: createInput(jsonPaste, true),
      output: out.stream,
      errorOutput: err.stream,
    })

    expect(code).toBe(0)
    const content = await readFile(targetFile, 'utf8')
    expect(content).toBe(`MASTER_115_COOKIE='UID=${secret}'\n`)
    expect(out.text()).toContain(targetFile)
    expect(out.text()).not.toContain(secret)
    expect(err.text()).not.toContain(secret)
  })

  it('rejects invalid input cleanly without writing file or echoing raw secrets', async () => {
    const dir = await makeTempDir()
    const targetFile = join(dir, 'should-not-exist.env')
    const out = createBufferWriter()
    const err = createBufferWriter()
    const secret = 'INVALID_SECRET_NEVER_ECHO_777'

    const code = await runCookieSetup({
      args: ['--file', targetFile],
      env: {},
      input: createInput(`not_a_115_cookie=${secret}\n`),
      output: out.stream,
      errorOutput: err.stream,
    })

    expect(code).toBe(1)
    expect(err.text()).toContain('COOKIE_INVALID')
    expect(err.text()).not.toContain(secret)
    expect(out.text()).not.toContain(secret)
    await expect(stat(targetFile)).rejects.toThrow()
  })
})
