import type { IRequest } from '@115master/shared'
import type { Drive115CoreDeps } from '../core/deps.ts'
import { Buffer } from 'node:buffer'
import { createDecipheriv, createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { UploadApiClient } from '../clients/upload/client.ts'
import { BlobFileSource, MultipartUpload } from '../clients/upload/multipart-upload.ts'

const initialized = { status: 1, pickcode: 'pending-pick', bucket: 'bucket', object: 'server/object', callback: { callback: '{"callbackUrl":"https://115.com/callback"}', callback_var: '{"x:pick_code":"pending-pick"}' } }
const credentials = { AccessKeyId: 'id', AccessKeySecret: 'secret', SecurityToken: 'token', Expiration: '2099-01-01T00:00:00Z' }

function server(policy: Pick<Drive115CoreDeps, 'strictPagination' | 'shouldRetryTransfer'> = {}) {
  const request = vi.fn<IRequest['request']>()
  const transport = { request, get: request, post: request }
  const onError = vi.fn()
  const client = new UploadApiClient({ fetchRequest: transport, proApiRequest: transport, crypto115: null!, onError, ...policy })
  return { client, request, onError }
}

it('intercepts account and transport failures once at the public upload boundary', async () => {
  const { client, request, onError } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '2', userkey: 'key' }))
  await expect(client.initialize({ filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', fileid: 'hash' })).rejects.toThrow('账号')
  expect(onError).toHaveBeenCalledTimes(1)
  expect(onError.mock.calls[0][0]).toMatchObject({ action: 'relogin' })
  request.mockRejectedValueOnce(new TypeError('network unavailable'))
  await expect(client.credentials()).rejects.toThrow('network unavailable')
  expect(onError).toHaveBeenCalledTimes(2)
})

it('explains when a server upload session has expired instead of silently restarting', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(new Response('<Error><Code>NoSuchUpload</Code></Error>', { status: 404 }))
  await expect(client.transfer({ bucket: 'bucket', object: 'object' }, credentials, 'GET', { uploadId: 'expired' })).rejects.toThrow('重新添加')
  request.mockResolvedValueOnce(new Response('<Error><Code>NoSuchUpload</Code></Error>', { status: 404 }))
  expect((await client.transfer({ bucket: 'bucket', object: 'object' }, credentials, 'DELETE', { uploadId: 'expired' })).ok).toBe(true)
})

it('uploads by digest when the server confirms an instant upload', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'instant-pick' }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  const result = await upload.start()
  expect(result).toMatchObject({ pickcode: 'instant-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', instant: true })
  expect(upload.state).toBe('completed')
  expect(request.mock.calls.map(([url]) => new URL(url).hostname)).not.toContain('bucket.oss-cn-shenzhen.aliyuncs.com')
})

function uploadFields(cipher: ArrayBuffer) {
  /** 115 对齐 16 字节的正文不附加整块填充。 */
  const decipher = createDecipheriv('aes-128-cbc', Buffer.from('fb1a19d652f5aaf7bc651d0f69bf422f', 'hex'), Buffer.from('69bf422f49960550a0ad44ec3446cb4c', 'hex')).setAutoPadding(false)
  const plain = Buffer.concat([decipher.update(Buffer.from(cipher)), decipher.final()])
  const padding = plain[plain.length - 1]
  const data = padding < 16 ? plain.subarray(0, plain.length - padding) : plain
  return new URLSearchParams(data.toString('utf8'))
}

it('retains zero-length files and keeps userkey local to signature generation', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'instant' }))
  await client.initialize({ filename: 'empty.txt', userid: '1', target: 'U_1_42', filesize: 0, fileid: 'DA39A3EE5E6B4B0D3255BFEF95601890AFD80709' })
  const fields = uploadFields(request.mock.calls[1][1]?.body as ArrayBuffer)
  expect(fields.get('filesize')).toBe('0')
  expect(fields.has('userkey')).toBe(false)
  expect(fields.get('sig')).toMatch(/^[A-F0-9]{40}$/)
})

it('answers the requested range challenge before declaring an instant upload', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json({ status: 7, sign_key: 'challenge', sign_check: '1-2' }))
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'verified' }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  expect(await upload.start()).toMatchObject({ pickcode: 'verified', instant: true })
  const cipher = request.mock.calls[3][1]?.body as ArrayBuffer
  const fields = uploadFields(cipher)
  expect(fields.get('sign_val')).toBe('5B2505039AC5AF9E197F5DAD04113906A9CF9A2A')
})

it('transfers parts to the server-assigned object and waits for registration', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<InitiateMultipartUploadResult><UploadId>session</UploadId></InitiateMultipartUploadResult>'))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'pending-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  const progress: { state: string, completed: number }[] = []
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client, onProgress: value => progress.push({ state: upload.state, completed: value.completed }) })
  expect(await upload.start()).toMatchObject({ pickcode: 'pending-pick', instant: false })
  expect(progress).toEqual([{ state: 'hashing', completed: 3 }, { state: 'uploading', completed: 0 }, { state: 'uploading', completed: 3 }])
  expect(request.mock.calls[2][0]).toBe('https://uplb.115.com/3.0/gettoken.php')
  for (const [url, options] of request.mock.calls.slice(3)) {
    expect(new URL(url).origin).toBe('https://bucket.oss-cn-shenzhen.aliyuncs.com')
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(new Headers(options?.headers).get('x-oss-security-token')).toBe(credentials.SecurityToken)
  }
  expect(request.mock.calls[4][0]).toContain('/server/object?')
  expect(new Headers(request.mock.calls[5][1]?.headers).get('x-oss-callback')).toBe(btoa(initialized.callback.callback))
})

function missingPartHeader() {
  const { client, request } = server()
  const bytes = new Uint8Array(8 * 1024 * 1024 + 3)
  const source = new BlobFileSource(new Blob([bytes]))
  const progress: number[] = []
  const upload = new MultipartUpload({
    source,
    filename: 'test.dmg',
    userid: '1',
    target: 'U_1_42',
    client,
    onProgress: ({ completed }) => {
      if (upload.state === 'uploading')
        progress.push(completed)
    },
  })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"one"' } }))
  request.mockResolvedValueOnce(new Response(''))
  const registration = { state: true, data: { pick_code: 'final', file_id: '900', sha1: createHash('sha1').update(bytes).digest('hex'), file_size: String(source.size), cid: '42' } }
  return { upload, request, progress, registration, source }
}

it('confirms a missing PUT ETag from the same upload without replaying or double-counting parts', async () => {
  const { upload, request, progress, registration, source } = missingPartHeader()
  request.mockResolvedValueOnce(new Response('<ListPartsResult><UploadId>session</UploadId><Part><PartNumber>2</PartNumber><Size>3</Size><ETag>&quot;693E9AF84D3DFCC71E640E005BDC5E2E&quot;</ETag></Part><IsTruncated>false</IsTruncated></ListPartsResult>'))
  request.mockResolvedValueOnce(Response.json(registration))
  const started = upload.start()
  await expect(upload.start()).rejects.toThrow('重复启动')
  await expect(started).resolves.toMatchObject({ pickcode: 'final', instant: false })
  expect(progress).toEqual([0, 8388608, source.size])
  expect(request.mock.calls.slice(4).map(([, options]) => options?.method)).toEqual(['PUT', 'PUT', 'GET', 'POST'])
  const query = new URL(request.mock.calls[6][0]).searchParams
  expect(query.get('uploadId')).toBe('session')
  expect(query.get('part-number-marker')).toBe('1')
  expect(request.mock.calls[7][1]?.body).toBe('<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>"one"</ETag></Part><Part><PartNumber>2</PartNumber><ETag>"693E9AF84D3DFCC71E640E005BDC5E2E"</ETag></Part></CompleteMultipartUpload>')
})

it.each([
  '<Part><PartNumber>1</PartNumber><Size>8388608</Size><ETag>one</ETag></Part>',
  '<Part><PartNumber>2</PartNumber><Size>2</Size><ETag>693e9af84d3dfcc71e640e005bdc5e2e</ETag></Part>',
  '<Part><PartNumber>2</PartNumber><Size>3</Size><ETag>  </ETag></Part>',
  '<UploadId>other</UploadId><Part><PartNumber>2</PartNumber><Size>3</Size><ETag>693e9af84d3dfcc71e640e005bdc5e2e</ETag></Part>',
])('preserves confirmed progress and skips completion without a valid part: %s', async (record) => {
  const { upload, request, progress } = missingPartHeader()
  request.mockResolvedValueOnce(new Response(`<ListPartsResult>${record}<IsTruncated>false</IsTruncated></ListPartsResult>`))
  await expect(upload.start()).rejects.toThrow(/分片/)
  expect(upload.state).toBe('failed')
  expect(upload.session).toMatchObject({ phase: 'uploading', parts: [{ partNumber: 1, size: 8388608, etag: '"one"' }] })
  expect(progress).toEqual([0, 8388608])
  expect(request.mock.calls.slice(4).map(([, options]) => options?.method)).toEqual(['PUT', 'PUT', 'GET'])
})

it.each([createHash('md5').update('abc').digest('hex'), 'opaque'])('does not merge an unverified same-size part on lookup or retry: %s', async (etag) => {
  const { upload, request, progress, registration } = missingPartHeader()
  const xml = `<ListPartsResult><UploadId>session</UploadId><Part><PartNumber>2</PartNumber><Size>3</Size><ETag>"${etag}"</ETag></Part><IsTruncated>false</IsTruncated></ListPartsResult>`
  request.mockResolvedValueOnce(new Response(xml))
  request.mockResolvedValue(Response.json(registration))
  await expect(upload.start()).rejects.toThrow('分片')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  const first = '<Part><PartNumber>1</PartNumber><Size>8388608</Size><ETag>"one"</ETag></Part>'
  request.mockResolvedValueOnce(new Response(xml.replace('<Part>', `${first}<Part>`)))
  await expect(upload.start()).rejects.toThrow('分片')
  expect(progress).toEqual([0, 8388608])
  expect(upload.session).toMatchObject({ phase: 'uploading', parts: [{ partNumber: 1, etag: '"one"' }] })
  expect(request.mock.calls.some(([, options]) => new Headers(options?.headers).has('x-oss-callback'))).toBe(false)
})

it.each([createHash('md5').update('xyz').digest('hex'), 'opaque'])('rechecks a matching ETag from a legacy checkpoint before merging: %s', async (etag) => {
  const { client, request } = server()
  const source = new BlobFileSource(new Blob(['abc']))
  const session = {
    version: 1 as const,
    filename: 'a.txt',
    filesize: source.size,
    userid: '1',
    target: 'U_1_42',
    sha1: await MultipartUpload.fingerprint(source),
    bucket: 'bucket',
    object: 'server/object',
    pickcode: 'pending',
    callback: initialized.callback,
    uploadId: 'session',
    partSize: 8388608,
    parts: [{ partNumber: 1, size: source.size, etag }],
    phase: 'uploading' as const,
  }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response(`<ListPartsResult><UploadId>session</UploadId><Part><PartNumber>1</PartNumber><Size>3</Size><ETag>${etag}</ETag></Part></ListPartsResult>`))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { file_id: '900', pick_code: 'final', sha1: session.sha1, file_size: '3', cid: '42' } }))
  const checkpoint = vi.fn()
  const upload = await MultipartUpload.resume(session, source, client, { onCheckpoint: checkpoint })
  await expect(upload.start()).rejects.toThrow('分片')
  expect(upload.state).toBe('failed')
  expect(upload.parts).toEqual([])
  expect(checkpoint).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'uploading', parts: [] }))
  expect(request.mock.calls.slice(2).map(([, options]) => options?.method)).toEqual(['GET'])
})

it('ignores a successful part lookup that arrives after pause', async () => {
  const { upload, request, progress } = missingPartHeader()
  request.mockImplementationOnce(async () => {
    void upload.pause()
    return new Response('<ListPartsResult><Part><PartNumber>2</PartNumber><Size>3</Size><ETag>693e9af84d3dfcc71e640e005bdc5e2e</ETag></Part></ListPartsResult>')
  })
  await expect(upload.start()).rejects.toThrow()
  expect(upload.state).toBe('paused')
  expect(upload.parts.map(part => part.partNumber)).toEqual([1])
  expect(progress).toEqual([0, 8388608])
  expect(request.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true)
})

it('propagates a failed ETag lookup and resumes from the server without replaying confirmed parts', async () => {
  const { upload, request, progress, registration, source } = missingPartHeader()
  request.mockResolvedValueOnce(new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }))
  await expect(upload.start()).rejects.toMatchObject({ statusCode: 403, ossCode: 'AccessDenied' })
  expect(progress).toEqual([0, 8388608])
  expect(upload.session?.phase).toBe('uploading')
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<ListPartsResult><Part><PartNumber>1</PartNumber><Size>8388608</Size><ETag>"one"</ETag></Part><Part><PartNumber>2</PartNumber><Size>3</Size><ETag>693e9af84d3dfcc71e640e005bdc5e2e</ETag></Part><IsTruncated>false</IsTruncated></ListPartsResult>'))
  request.mockResolvedValueOnce(Response.json(registration))
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'final' })
  expect(progress).toEqual([0, 8388608, source.size])
  expect(request.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(2)
})

it('enables server SHA-1 verification before transferring sequential parts', async () => {
  const { client, request } = server()
  let verifiable = false
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockImplementationOnce(async (url) => {
    const params = new URL(url).searchParams
    verifiable = params.has('sequential') && params.has('x-oss-enable-sha1')
    return new Response('<UploadId>session</UploadId>')
  })
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockImplementationOnce(async () => Response.json(verifiable
    ? { state: true, data: { pick_code: 'pending-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }
    : { state: false, code: 10002, message: '校验文件失败，请重新上传。' }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'pending-pick', instant: false })
  expect(upload.state).toBe('completed')
})

it('uses the final registered identity when it differs from the initialization ticket', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'final-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'final-pick', instant: false })
  expect(upload.session).toMatchObject({ phase: 'completed', pickcode: 'final-pick' })
})

it.each([
  { sha1: 'different-content' },
  { file_size: '4' },
  { cid: '43' },
  { file_id: '' },
  { pick_code: '' },
])('rejects a successful callback with an unrelated or incomplete identity: %j', async (mismatch) => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'final-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42', ...mismatch } }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).rejects.toThrow('登记未确认')
  expect(upload.state).toBe('failed')
})

it('aborts an in-flight part on pause and restores only server-confirmed parts', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  let entered!: () => void
  const sending = new Promise<void>(resolve => entered = resolve)
  request.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new DOMException('paused', 'AbortError')))
    entered()
  }))
  const source = new BlobFileSource(new Blob(['abc']))
  const upload = new MultipartUpload({ source, filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  const pending = upload.start().catch(e => e)
  await sending
  upload.pause()
  await pending
  expect(upload.state).toBe('paused')
  expect(upload.session).toMatchObject({ uploadId: 'session', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D' })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<ListPartsResult><IsTruncated>false</IsTruncated></ListPartsResult>'))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'pending-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  const restored = await MultipartUpload.resume(upload.session!, source, client)
  expect(await restored.start()).toMatchObject({ pickcode: 'pending-pick', instant: false })
})

it('recovers a lost registration response without uploading the file again', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: '"part1"' }], phase: 'registering' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '900', cid: '42', pc: 'pending-pick', sha: session.sha1, s: 3 }] }))
  const upload = await MultipartUpload.resume(session, new BlobFileSource(new Blob(['abc'])), client)
  expect(await upload.start()).toMatchObject({ pickcode: 'pending-pick', instant: false })
  expect(request.mock.calls.every(([url]) => new URL(url).hostname === 'webapi.115.com')).toBe(true)
})

it('confirms a recovered upload by digest without enumerating its destination', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_0', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: '"part1"' }], phase: 'registering' as const }
  request.mockImplementation(async (url, options) => {
    if (new URL(url).pathname === '/files/uploadinfo')
      return Response.json({ user_id: '1', userkey: 'key' })
    if (new URL(url).pathname !== '/files/search' || options?.params?.search_value !== session.sha1)
      throw new Error('Full directory enumeration is unavailable')
    return Response.json({ state: true, count: 1, data: options.params.offset === 0 ? [{ fid: '900', cid: '0', n: 'a.txt', pc: 'final-pick', sha: session.sha1, s: 3 }] : [] })
  })
  await expect(MultipartUpload.confirm(session, client)).resolves.toMatchObject({ pickcode: 'final-pick', sha1: session.sha1, instant: false })
})

it.each(['pending-pick', 'other-pick'])('does not confirm a file in a child directory even with matching content and code %s', async (pickcode) => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_0', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: pickcode, sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [] }))
  await expect(client.registered(session)).resolves.toBe(false)
})

it('confirms registration before requiring access to the original file', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: '"part1"' }], phase: 'registering' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '900', cid: '42', pc: 'pending-pick', sha: session.sha1, s: 3 }] }))
  const upload = await MultipartUpload.resume(session, { size: 3, read: async () => {
    throw new Error('original file unavailable')
  } }, client)
  expect(await upload.start()).toMatchObject({ pickcode: 'pending-pick', instant: false })
  expect(request.mock.calls.every(([url]) => new URL(url).hostname === 'webapi.115.com')).toBe(true)
})

it('recovers the final identity by unique filename and content after a lost callback', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [{ partNumber: 1, size: 3, etag: '"part1"' }], phase: 'registering' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [{ fid: '901', cid: '42', n: 'other.txt', pc: 'unrelated', sha: session.sha1, s: 3 }, { fid: '900', cid: '42', n: 'a.txt', pc: 'final-pick', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [] }))
  const upload = await MultipartUpload.resume(session, new BlobFileSource(new Blob(['abc'])), client)
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'final-pick', instant: false })
  expect(upload.session).toMatchObject({ phase: 'completed', pickcode: 'final-pick' })
  expect(request.mock.calls.every(([url]) => new URL(url).hostname === 'webapi.115.com')).toBe(true)
})

it('does not guess a final identity when matching files span multiple search pages', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'first', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [{ fid: '901', cid: '42', n: 'a.txt', pc: 'second', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [] }))
  expect(await client.registered(session)).toBe(false)
})

it('checks further search pages when the reported count understates matching files', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'first', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [{ fid: '901', cid: '42', n: 'a.txt', pc: 'second', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, data: [] }))
  await expect(client.registered(session)).resolves.toBe(false)
})

it('stops an incomplete search instead of looping over a repeated page', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 2, data: [] }))
  await expect(client.registered(session)).rejects.toThrow('搜索不完整')
})

it('recognizes the search endpoint resetting an exhausted offset to its first page', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockImplementation(async () => Response.json({ state: true, offset: 0, count: 1, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: session.sha1, s: 3 }] }))
  await expect(client.registered(session)).resolves.toBe('final')
})

it('does not infer a unique registration from a rewound page under strict pagination', async () => {
  const { client, request } = server({ strictPagination: true })
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockImplementation(async () => Response.json({ state: true, offset: 0, count: 1, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: session.sha1, s: 3 }] }))
  await expect(client.registered(session)).rejects.toThrow('搜索不完整')
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([undefined, 1])('checks that a noninitial empty page confirms the search offset %s in strict mode', async (offset) => {
  const { client, request } = server({ strictPagination: true })
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, offset: 0, data: [{ fid: '900', cid: '42', n: 'a.txt', pc: 'final', sha: session.sha1, s: 3 }] }))
  request.mockResolvedValueOnce(Response.json({ state: true, count: 1, offset, data: [] }))
  const registration = client.registered(session)
  if (offset === undefined)
    await expect(registration).rejects.toThrow('搜索不完整')
  else
    await expect(registration).resolves.toBe('final')
  expect(request).toHaveBeenCalledTimes(2)
})

it('stops a registration search after 100 short pages', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockImplementation(async (_url, options) => {
    const offset = Number(options?.params?.offset)
    return Response.json({ state: true, offset, count: 10000, data: offset <= 100 ? [{ fid: String(offset + 1) }] : [] })
  })
  await expect(client.registered(session)).rejects.toThrow('搜索不完整')
  expect(request).toHaveBeenCalledTimes(100)
})

it('leaves a capped search unconfirmed instead of assuming its only match is unique', async () => {
  const { client, request } = server()
  const session = { filename: 'a.txt', target: 'U_1_42', pickcode: 'pending-pick', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', filesize: 3 }
  request.mockImplementation(async (_url, options) => {
    const offset = Number(options?.params?.offset)
    return Response.json({ state: true, count: 10000, data: offset < 10000
      ? Array.from({ length: 100 }, (_, index) => ({ fid: String(offset + index + 1), cid: '42', n: offset + index === 0 ? 'a.txt' : 'copy.txt', pc: `pick-${offset + index}`, sha: session.sha1, s: 3 }))
      : [] })
  })
  await expect(client.registered(session)).rejects.toThrow('搜索不完整')
})

it('cancels the saved multipart session without restarting it', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [], phase: 'uploading' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response(null, { status: 204 }))
  const upload = await MultipartUpload.resume(session, new BlobFileSource(new Blob(['abc'])), client)
  await upload.abort()
  expect(upload.state).toBe('aborted')
  expect(request.mock.calls[2][1]?.method).toBe('DELETE')
  await expect(upload.start()).rejects.toThrow('重复启动')
})

it('refreshes expired credentials and retries the failed part', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValueOnce(new Response('<Error><Code>SecurityTokenExpired</Code></Error>', { status: 403 }))
  request.mockResolvedValueOnce(Response.json({ ...credentials, AccessKeyId: 'renewed' }))
  request.mockResolvedValueOnce(new Response('', { headers: { ETag: '"part1"' } }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'pending-pick', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  expect(await upload.start()).toMatchObject({ pickcode: 'pending-pick' })
  expect(new Headers(request.mock.calls[6][1]?.headers).get('authorization')).toMatch(/^OSS renewed:/)
})

it.each(['AccessDenied', 'SignatureDoesNotMatch', 'InvalidSecurityToken'])('does not retry or refresh credentials for %s', async (code) => {
  const { client, request, onError } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockResolvedValue(new Response(`<Error><Code>${code}</Code><Message>private-fixture</Message><EC>0003-00000205</EC><StringToSign>private-fixture</StringToSign></Error>`, { status: 403 }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).rejects.toMatchObject({ action: 'none', retryable: false, statusCode: 403, ossCode: code, ossEc: '0003-00000205' })
  expect(request).toHaveBeenCalledTimes(5)
  expect(JSON.stringify(onError.mock.calls)).not.toContain('private-fixture')
})

it('bounds OSS error parsing and discards unsupported error fields', async () => {
  const { client, request, onError } = server()
  let cancelled = false
  request.mockResolvedValue(new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`<Error><Code>AccessDenied</Code><EC>0003-00000205</EC>${'x'.repeat(65536)}`))
    },
    cancel() { cancelled = true },
  }), { status: 403 }))
  await expect(client.transfer({ bucket: 'bucket', object: 'object' }, credentials, 'POST', { uploads: '' }))
    .rejects
    .toMatchObject({ ossCode: 'AccessDenied', retryable: false })
  expect(cancelled).toBe(true)
  expect(JSON.stringify(onError.mock.calls)).not.toContain('xxx')
})

it('reports initialization and multipart creation before any file bytes are sent', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }))
  const onStage = vi.fn()
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client, onStage })
  await expect(upload.start()).rejects.toMatchObject({ ossCode: 'AccessDenied' })
  expect(onStage.mock.calls.map(([stage]) => stage)).toEqual(['hashing', 'initializing', 'creating-multipart'])
  expect(upload.session).toBeNull()
  expect(request).toHaveBeenCalledTimes(4)
})

it('refreshes an explicitly expired token only once while creating the multipart session', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<Error><Code>SecurityTokenExpired</Code></Error>', { status: 403 }))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<Error><Code>SecurityTokenExpired</Code></Error>', { status: 403 }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).rejects.toMatchObject({ ossCode: 'SecurityTokenExpired' })
  expect(request).toHaveBeenCalledTimes(6)
})

it('refuses to resume a session under another account', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [], phase: 'uploading' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '2', userkey: 'different-key' }))
  const upload = await MultipartUpload.resume(session, new BlobFileSource(new Blob(['abc'])), client)
  await expect(upload.start()).rejects.toThrow('账号')
  expect(request.mock.calls.every(([url]) => new URL(url).hostname === 'webapi.115.com')).toBe(true)
})

it('encodes aligned requests without an extra full padding block', async () => {
  const { client, request } = server()
  for (let length = 1; length <= 16; length++) {
    request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
    request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'instant' }))
    await client.initialize({ filename: 'a'.repeat(length), userid: '1', target: 'U_1_42', filesize: 3, fileid: 'A9993E364706816ABA3E25717850C26C9CD0D89D' })
    const cipher = request.mock.calls[request.mock.calls.length - 1][1]?.body as ArrayBuffer
    const decipher = createDecipheriv('aes-128-cbc', Buffer.from('fb1a19d652f5aaf7bc651d0f69bf422f', 'hex'), Buffer.from('69bf422f49960550a0ad44ec3446cb4c', 'hex')).setAutoPadding(false)
    const plain = Buffer.concat([decipher.update(Buffer.from(cipher)), decipher.final()])
    expect(plain[plain.length - 1]).not.toBe(16)
  }
})

it('decodes an encrypted and compressed initialization response', async () => {
  const { client, request } = server()
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  // Fixed AES-CBC + literal LZ4 fixture generated independently with OpenSSL.
  request.mockResolvedValueOnce(new Response(Buffer.from('BTtDdv10nPjYM9uauq5GBDHsuecs48cCCKU4iUhQHf9xQyiMXlGhajqY+Q+elbIp', 'base64')))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  expect(await upload.start()).toMatchObject({ pickcode: 'encrypted-pick', instant: true })
  expect(request.mock.calls[1][1]?.responseType).toBe('arraybuffer')
})

it('does not send credentials to a malformed bucket destination', async () => {
  const { client, request } = server()
  await expect(client.transfer({ bucket: 'attacker@evil.example/path', object: 'file' }, credentials, 'PUT', {})).rejects.toThrow('目标')
  expect(request).not.toHaveBeenCalled()
})

it('reuses a verified immutable Blob source without reading its contents twice', async () => {
  const { client, request } = server()
  const blob = new Blob(['abc'])
  const read = vi.spyOn(blob, 'slice')
  const source = new BlobFileSource(blob)
  await MultipartUpload.fingerprint(source)
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json({ status: 2, pickcode: 'instant' }))
  const upload = new MultipartUpload({ source, filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'instant' })
  expect(read).toHaveBeenCalledTimes(1)
})

it('stops OSS part restoration when the cursor repeats', async () => {
  const { client, request } = server()
  const session = { version: 1 as const, filename: 'a.txt', filesize: 3, userid: '1', target: 'U_1_42', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', bucket: 'bucket', object: 'server/object', pickcode: 'pending-pick', callback: initialized.callback, uploadId: 'session', partSize: 8388608, parts: [], phase: 'uploading' as const }
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json(credentials))
  const page = '<ListPartsResult><IsTruncated>true</IsTruncated><NextPartNumberMarker>1</NextPartNumberMarker></ListPartsResult>'
  request.mockResolvedValueOnce(new Response(page))
  request.mockResolvedValueOnce(new Response(page))
  const upload = await MultipartUpload.resume(session, new BlobFileSource(new Blob(['abc'])), client)
  await expect(upload.start()).rejects.toThrow('分片分页响应无效')
  expect(request).toHaveBeenCalledTimes(4)
})

it('does not retry an upload part when the transport policy blocks retry', async () => {
  const { client, request } = server({ shouldRetryTransfer: () => false })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(Response.json(credentials))
  request.mockResolvedValueOnce(new Response('<InitiateMultipartUploadResult><UploadId>session</UploadId></InitiateMultipartUploadResult>'))
  request.mockRejectedValue(new Error('request blocked'))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).rejects.toThrow('request blocked')
  expect(request).toHaveBeenCalledTimes(5)
})

it.each(['near-expiry', 'ExpiredToken', 'SecurityTokenExpired'])('renews %s credentials before completing without retransmitting parts', async (reason) => {
  const { client, request } = server()
  const original = { ...credentials }
  const tokens = vi.spyOn(client, 'credentials')
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce({ ...credentials, AccessKeyId: 'renewed' })
  request.mockResolvedValueOnce(Response.json({ user_id: '1', userkey: 'test-key' }))
  request.mockResolvedValueOnce(Response.json(initialized))
  request.mockResolvedValueOnce(new Response('<UploadId>session</UploadId>'))
  request.mockImplementationOnce(async () => {
    if (reason === 'near-expiry')
      original.Expiration = new Date(Date.now() + 30_000).toISOString()
    return new Response('', { headers: { ETag: '"part1"' } })
  })
  if (reason !== 'near-expiry')
    request.mockResolvedValueOnce(new Response(`<Error><Code>${reason}</Code></Error>`, { status: 403 }))
  request.mockResolvedValueOnce(Response.json({ state: true, data: { pick_code: 'final', file_id: '900', sha1: 'A9993E364706816ABA3E25717850C26C9CD0D89D', file_size: '3', cid: '42' } }))
  const upload = new MultipartUpload({ source: new BlobFileSource(new Blob(['abc'])), filename: 'a.txt', userid: '1', target: 'U_1_42', client })
  await expect(upload.start()).resolves.toMatchObject({ pickcode: 'final' })
  expect(tokens).toHaveBeenCalledTimes(2)
  expect(request.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(1)
  expect(new Headers(request.mock.calls.at(-1)?.[1]?.headers).get('authorization')).toMatch(/^OSS renewed:/)
})
