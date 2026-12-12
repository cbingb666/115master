import type { Api } from '@115master/drive115'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { Core } from '@115master/drive115'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { success } from './results.ts'
import { RequestControlError } from './runtime/requestControl.ts'
import { createTestSession } from './testing/clock.ts'
import { Uploads } from './uploads.ts'

afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), '115-upload-test-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const root = join(directory, 'allowed')
  await mkdir(root)
  const session = createTestSession(join(directory, 'state'))
  return { root, session, uploads: new Uploads(session, [root]) }
}

function getResumeId(result: Awaited<ReturnType<Uploads['upload']>>) {
  if (!('resumeId' in result) || !result.resumeId)
    throw new Error('Expected a resumable upload')
  return result.resumeId
}

it('blocks uploads with no roots, through a sibling path, and through a symlink escaping a root', async () => {
  const { root, session, uploads } = await setup()
  const sibling = `${root}-sibling`
  const outside = join(sibling, 'sample.txt')
  await mkdir(sibling)
  await writeFile(outside, 'fixture')
  await symlink(sibling, join(root, 'external'), 'junction')
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)

  await expect(new Uploads(session, []).upload({ path: outside, cid: '0' })).rejects.toThrow('--upload-root')
  await expect(uploads.upload({ path: outside, cid: '0' })).rejects.toThrow('--upload-root')
  await expect(uploads.upload({ path: join(root, 'external', 'sample.txt'), cid: '0' })).rejects.toThrow('--upload-root')
  expect(fetch).not.toHaveBeenCalled()
  expect(await uploads.list()).toEqual([])
})

it.each(['cookies.json', '..state.json'])('blocks uploading state file %s from an authorized ancestor directory', async (filename) => {
  const { session } = await setup()
  const uploads = new Uploads(session, [dirname(session.dataDir)])
  await mkdir(session.dataDir)
  const path = join(session.dataDir, filename)
  await writeFile(path, 'fixture')
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)

  await expect(uploads.upload({ path, cid: '0' })).rejects.toThrow('不能上传 MCP 凭据或恢复记录')
  expect(fetch).not.toHaveBeenCalled()
})

it('requires a matching file, destination, and account to resume an upload', async () => {
  const { root, session } = await setup()
  const uploads = new Uploads(session, [join(root, 'missing'), root])
  const path = join(root, 'sample.txt')
  const otherPath = join(root, 'other.txt')
  await writeFile(path, 'fixture')
  await writeFile(otherPath, 'fixture')
  let userid = 101
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: userid } })))
  const initialize = vi.spyOn(session.drive.upload, 'initialize').mockResolvedValue({ state: true, code: 0, message: '', status: 0 })

  const interrupted = await uploads.upload({ path, cid: '0' })
  expect(interrupted).toMatchObject({ state: false, resumeId: expect.any(String) })
  const resumeId = getResumeId(interrupted)

  await expect(uploads.upload({ path: otherPath, cid: '0', resumeId })).rejects.toThrow('不匹配')
  await expect(uploads.upload({ path, cid: '42', resumeId })).rejects.toThrow('不匹配')
  userid = 102
  await expect(uploads.upload({ path, cid: '0', resumeId })).rejects.toThrow('不匹配')

  expect(initialize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ filename: 'sample.txt', target: 'U_1_0', userid: '101' }), expect.any(AbortSignal))
  expect(await uploads.list()).toEqual([{ resumeId, filename: 'sample.txt', cid: '0', phase: 'initializing' }])
})

it.each([
  { code: Core.Drive115ErrorCode.SessionExpired, action: 'relogin', retryable: false, hint: 'auth_login' },
  { code: Core.Drive115ErrorCode.CaptchaRequired, action: 'verify', retryable: false, hint: 'auth_verify' },
  { code: Core.Drive115ErrorCode.NetworkError, action: 'retry', retryable: true, hint: 'resumeId' },
  { code: Core.Drive115ErrorCode.NetworkError, action: 'retry', retryable: false, hint: '核对' },
])('keeps the safe error classification and resume ID for $action with retryable=$retryable', async ({ code, action, retryable, hint }) => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, 'fixture')
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  const privateFixture = 'fixture-private-error-detail'
  vi.spyOn(session.drive.upload, 'initialize').mockRejectedValue(new Core.Drive115Error(privateFixture, code, {
    retryable,
    cause: new Error(privateFixture),
    details: { verifyUrl: `https://example.test/${privateFixture}` },
  }))

  const result = await uploads.upload({ path, cid: '0' })
  const response = success(result)
  expect(response).toMatchObject({ isError: true, structuredContent: {
    result: { state: false, resumeId: expect.any(String), code, action, retryable, message: expect.stringContaining(hint) },
  } })
  expect(JSON.stringify(response)).not.toContain(privateFixture)
  expect(await uploads.list()).toEqual([{ resumeId: getResumeId(result), filename: 'sample.txt', cid: '0', phase: 'initializing' }])
})

it.each(['another', 'longer fixture'])('keeps a failed resume record when the local file changes to %s', async (contents) => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, contents)
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  const resumeId = randomUUID()
  const directory = join(session.dataDir, 'uploads')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(join(directory, `${resumeId}.json`), JSON.stringify({
    version: 1,
    path: await realpath(path),
    cid: '0',
    userid: '101',
    filename: 'sample.txt',
    session: {
      version: 1,
      filename: 'sample.txt',
      filesize: 'fixture'.length,
      userid: '101',
      target: 'U_1_0',
      sha1: '51CFF3C1F0BC59F6187E7040CC12A4E9B1ECA7AA',
      bucket: 'fixture-bucket',
      object: 'fixture-object',
      callback: { callback: 'fixture', callback_var: 'fixture' },
      uploadId: 'fixture-upload',
      pickcode: 'fixture-pickcode',
      partSize: 100 * 1024,
      parts: [],
      phase: 'uploading',
    } satisfies Api.UploadApi.UploadSession,
  }))

  await expect(uploads.upload({ path, cid: '0', resumeId })).resolves.toMatchObject({
    state: false,
    resumeId,
    code: Core.Drive115ErrorCode.DecodeError,
    action: 'retry',
    retryable: false,
  })
  expect(await uploads.list()).toEqual([{ resumeId, filename: 'sample.txt', cid: '0', phase: contents.length === 'fixture'.length ? 'hashing' : 'uploading' }])
})

it('keeps a cancelled upload available to resume with the original file', async () => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, 'fixture')
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  const initialize = vi.spyOn(session.drive.upload, 'initialize').mockResolvedValue({ state: true, code: 0, message: '', status: 2, pickcode: 'fixture' })
  const controller = new AbortController()

  const cancelled = await uploads.upload({ path, cid: '0' }, controller.signal, () => controller.abort())
  expect(cancelled).toMatchObject({ state: false, resumeId: expect.any(String), action: 'retry', retryable: true })
  expect(initialize).not.toHaveBeenCalled()
  await expect(uploads.upload({ path, cid: '0', resumeId: getResumeId(cancelled) })).resolves.toMatchObject({ state: true, instant: true })
  expect(await uploads.list()).toEqual([])
})

it('rejects a live resume lock and recovers a lock left by an exited process', async () => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, 'fixture')
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  const initialize = vi.spyOn(session.drive.upload, 'initialize')
    .mockResolvedValueOnce({ state: true, code: 0, message: '', status: 0 })
    .mockResolvedValueOnce({ state: true, code: 0, message: '', status: 2, pickcode: 'fixture' })
  const interrupted = await uploads.upload({ path, cid: '0' })
  const input = { path, cid: '0', resumeId: getResumeId(interrupted) }
  const lock = join(session.dataDir, 'uploads', `${input.resumeId}.lock`)
  const ownerId = '20cfe627-2410-4f3f-9f49-97685451a5a4'
  const liveOwner = join(lock, `${process.pid}-${ownerId}`)
  await mkdir(lock)
  await writeFile(liveOwner, '')

  await expect(uploads.upload(input)).rejects.toThrow('上传任务正在运行')
  expect(initialize).toHaveBeenCalledTimes(1)
  expect((await stat(liveOwner)).isFile()).toBe(true)

  await unlink(liveOwner)
  const exitedPid = process.pid + 1
  await writeFile(join(lock, `${exitedPid}-${ownerId}`), '')
  const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid === process.pid && signal === 0)
      return true
    expect([pid, signal]).toEqual([exitedPid, 0])
    throw Object.assign(new Error('Fixture process exited'), { code: 'ESRCH' })
  })
  try {
    await expect(uploads.upload(input)).resolves.toMatchObject({ state: true, pickcode: 'fixture', instant: true })
    expect(kill.mock.calls.filter(([pid]) => pid === exitedPid)).toHaveLength(1)
  }
  finally {
    kill.mockRestore()
  }
  await expect(stat(lock)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await uploads.list()).toEqual([])
})

it('preserves cooldown timing and the upload resume record without retrying initialization', async () => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, 'fixture')
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  const initialize = vi.spyOn(session.drive.upload, 'initialize').mockRejectedValue(new RequestControlError('RATE_LIMITED', 'fixture-private', {
    action: 'wait',
    retryable: true,
    requestSent: true,
    statusCode: 429,
    retryAfterSeconds: 60,
    resumeAt: '2030-01-01T00:01:00.000Z',
  }))
  const result = await uploads.upload({ path, cid: '0' })
  expect(result).toMatchObject({ state: false, resumeId: expect.any(String), code: 'RATE_LIMITED', action: 'wait', retryAfterSeconds: 60, requestSent: true, message: expect.stringContaining('冷却') })
  expect(JSON.stringify(result)).not.toContain('fixture-private')
  expect(initialize).toHaveBeenCalledOnce()
  expect(await uploads.list()).toHaveLength(1)
})

it('preserves the actual failed stage and non-retryable OSS denial in the recovery record', async () => {
  const { root, session, uploads } = await setup()
  const path = join(root, 'sample.txt')
  await writeFile(path, 'fixture')
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ state: true, data: { uid: 101 } })))
  vi.spyOn(session.drive.upload, 'initialize').mockResolvedValue({ state: true, code: 0, message: '', status: 1, pickcode: 'fixture-pick', bucket: 'bucket', object: 'fixture-object', callback: { callback: 'fixture', callback_var: 'fixture' } })
  vi.spyOn(session.drive.upload, 'credentials').mockResolvedValue({ StatusCode: '200', AccessKeyId: 'fixture', AccessKeySecret: 'fixture', SecurityToken: 'fixture', Expiration: '2099-01-01T00:00:00Z' })
  const transfer = vi.spyOn(session.drive.upload, 'transfer').mockRejectedValue(new Core.Drive115Error('private-fixture', Core.Drive115ErrorCode.UploadRejected, {
    statusCode: 403,
    retryable: false,
    ossCode: 'AccessDenied',
    ossEc: '0003-00000205',
  }))
  const result = await uploads.upload({ path, cid: '0' })
  expect(result).toMatchObject({ state: false, phase: 'creating-multipart', action: 'none', retryable: false, ossCode: 'AccessDenied', message: expect.stringContaining('权限策略') })
  expect(transfer).toHaveBeenCalledTimes(1)
  expect(await uploads.list()).toEqual([{ resumeId: getResumeId(result), filename: 'sample.txt', cid: '0', phase: 'creating-multipart' }])
  expect(JSON.stringify(result)).not.toContain('private-fixture')
})

it('lists legacy recovery records without a phase field', async () => {
  const { root, session, uploads } = await setup()
  const id = randomUUID()
  const directory = join(session.dataDir, 'uploads')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, `${id}.json`), JSON.stringify({ version: 1, path: join(root, 'sample.txt'), cid: '0', userid: '101', filename: 'sample.txt' }))
  expect(await uploads.list()).toEqual([{ resumeId: id, filename: 'sample.txt', cid: '0', phase: 'hashing' }])
})
