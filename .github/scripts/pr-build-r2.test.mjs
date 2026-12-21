import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'
import {
  buildPrScriptKey,
  buildPublicScriptUrl,
  extractZipFile,
  MAX_USERSCRIPT_BYTES,
  REQUIRED_R2_ENV_KEYS,
  resolveR2Config,
  signAwsV4Request,
  uploadToR2,
  validateUserscript,
} from './pr-build-r2.mjs'

const validUserscript = [
  '// ==UserScript==',
  '// @name         115Master',
  '// @version      2.2.1',
  '// ==/UserScript==',
  'console.log("115Master")',
].join('\n')

function buildZip(entries, { zip64 = false } = {}) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8')
    const method = entry.method ?? 8
    const compressed = method === 8 ? deflateRawSync(raw) : raw
    const checksum = entry.crc ?? crc32(raw)
    const declaredUncompressed = entry.uncompressedSize ?? raw.length
    const dataDescriptor = Boolean(entry.dataDescriptor)
    const flags = (entry.flags ?? 0) | (dataDescriptor ? 0x0008 : 0)
    const cdNameBuf = Buffer.from(entry.name, 'utf8')
    const lfhNameBuf = Buffer.from(entry.localName ?? entry.name, 'utf8')

    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034B50, 0)
    lfh.writeUInt16LE(zip64 ? 45 : 20, 4)
    lfh.writeUInt16LE(flags, 6)
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt32LE(dataDescriptor ? 0 : checksum, 14)
    lfh.writeUInt32LE(dataDescriptor ? 0 : compressed.length, 18)
    lfh.writeUInt32LE(dataDescriptor ? 0 : declaredUncompressed, 22)
    lfh.writeUInt16LE(lfhNameBuf.length, 26)
    lfh.writeUInt16LE(0, 28)

    localParts.push(lfh, lfhNameBuf, compressed)
    let localLength = lfh.length + lfhNameBuf.length + compressed.length
    if (dataDescriptor) {
      const descriptor = Buffer.alloc(16)
      descriptor.writeUInt32LE(0x08074B50, 0)
      descriptor.writeUInt32LE(checksum, 4)
      descriptor.writeUInt32LE(compressed.length, 8)
      descriptor.writeUInt32LE(declaredUncompressed, 12)
      localParts.push(descriptor)
      localLength += descriptor.length
    }

    let cdExtra = Buffer.alloc(0)
    if (zip64) {
      cdExtra = Buffer.alloc(28)
      cdExtra.writeUInt16LE(0x0001, 0)
      cdExtra.writeUInt16LE(24, 2)
      cdExtra.writeBigUInt64LE(BigInt(declaredUncompressed), 4)
      cdExtra.writeBigUInt64LE(BigInt(compressed.length), 12)
      cdExtra.writeBigUInt64LE(BigInt(offset), 20)
    }

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014B50, 0)
    cd.writeUInt16LE(zip64 ? 45 : 20, 4)
    cd.writeUInt16LE(zip64 ? 45 : 20, 6)
    cd.writeUInt16LE(flags, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt32LE(checksum, 16)
    cd.writeUInt32LE(zip64 ? 0xFFFFFFFF : compressed.length, 20)
    cd.writeUInt32LE(zip64 ? 0xFFFFFFFF : declaredUncompressed, 24)
    cd.writeUInt16LE(cdNameBuf.length, 28)
    cd.writeUInt16LE(cdExtra.length, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt32LE(zip64 ? 0xFFFFFFFF : offset, 42)

    centralParts.push(cd, cdNameBuf, cdExtra)
    offset += localLength
  }

  const cdOffset = offset
  const cdBuffer = Buffer.concat(centralParts)
  const parts = [...localParts, cdBuffer]

  if (zip64) {
    const zip64EocdOffset = cdOffset + cdBuffer.length
    const zip64Eocd = Buffer.alloc(56)
    zip64Eocd.writeUInt32LE(0x06064B50, 0)
    zip64Eocd.writeBigUInt64LE(44n, 4)
    zip64Eocd.writeUInt16LE(45, 12)
    zip64Eocd.writeUInt16LE(45, 14)
    zip64Eocd.writeUInt32LE(0, 16)
    zip64Eocd.writeUInt32LE(0, 20)
    zip64Eocd.writeBigUInt64LE(BigInt(entries.length), 24)
    zip64Eocd.writeBigUInt64LE(BigInt(entries.length), 32)
    zip64Eocd.writeBigUInt64LE(BigInt(cdBuffer.length), 40)
    zip64Eocd.writeBigUInt64LE(BigInt(cdOffset), 48)

    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064B50, 0)
    locator.writeUInt32LE(0, 4)
    locator.writeBigUInt64LE(BigInt(zip64EocdOffset), 8)
    locator.writeUInt32LE(1, 16)

    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054B50, 0)
    eocd.writeUInt16LE(0xFFFF, 4)
    eocd.writeUInt16LE(0xFFFF, 6)
    eocd.writeUInt16LE(0xFFFF, 8)
    eocd.writeUInt16LE(0xFFFF, 10)
    eocd.writeUInt32LE(0xFFFFFFFF, 12)
    eocd.writeUInt32LE(0xFFFFFFFF, 16)
    eocd.writeUInt16LE(0, 20)

    parts.push(zip64Eocd, locator, eocd)
    return Buffer.concat(parts)
  }

  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054B50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuffer.length, 12)
  eocd.writeUInt32LE(cdOffset, 16)
  eocd.writeUInt16LE(0, 20)

  parts.push(eocd)
  return Buffer.concat(parts)
}

test('extractZipFile extracts 115master.user.js from stored, deflated, streaming data-descriptor, ArrayBuffer, and ZIP64 archives', () => {
  const deflatedStreaming = buildZip([
    { name: '115master.user.js', content: validUserscript, method: 8, dataDescriptor: true },
    { name: '115master.meta.js', content: '// ==UserScript==\n// ==/UserScript==', method: 8, dataDescriptor: true },
  ])
  const stored = buildZip([
    { name: '115master.user.js', content: validUserscript, method: 0 },
  ])
  const zip64 = buildZip([
    { name: '115master.user.js', content: validUserscript, method: 8, dataDescriptor: true },
  ], { zip64: true })

  const arrayBuffer = deflatedStreaming.buffer.slice(
    deflatedStreaming.byteOffset,
    deflatedStreaming.byteOffset + deflatedStreaming.byteLength,
  )

  for (const input of [deflatedStreaming, arrayBuffer, stored, zip64])
    assert.equal(extractZipFile(input).toString('utf8'), validUserscript)
})

test('extractZipFile rejects missing file, path traversal, duplicates, header mismatch, bad CRC, and zip bombs', () => {
  assert.throws(
    () => extractZipFile(buildZip([{ name: '115master.meta.js', content: validUserscript }])),
    /Missing 115master\.user\.js/,
  )

  for (const unsafeName of ['../115master.user.js', 'sub/../115master.user.js', './115master.user.js', '/115master.user.js', 'dir\\115master.user.js']) {
    assert.throws(
      () => extractZipFile(buildZip([
        { name: '115master.user.js', content: validUserscript },
        { name: unsafeName, content: 'x' },
      ])),
      /Unsafe ZIP entry path/,
    )
  }

  assert.throws(
    () => extractZipFile(buildZip([
      { name: '115master.user.js', content: validUserscript },
      { name: '115master.user.js', content: validUserscript },
    ])),
    /duplicate entry/,
  )

  assert.throws(
    () => extractZipFile(buildZip([
      { name: '115master.user.js', localName: 'other.user.js', content: validUserscript },
    ])),
    /local file header name mismatch/,
  )

  assert.throws(
    () => extractZipFile(buildZip([
      { name: '115master.user.js', content: validUserscript, crc: 0x12345678 },
    ])),
    /CRC32 mismatch/,
  )

  assert.throws(
    () => extractZipFile(buildZip([
      { name: '115master.user.js', content: validUserscript },
    ]), '115master.user.js', { maxBytes: 16 }),
    /exceeds size limit/,
  )

  const forgedSizeBomb = buildZip([
    { name: '115master.user.js', content: 'A'.repeat(4096), uncompressedSize: 32, method: 8 },
  ])
  assert.throws(
    () => extractZipFile(forgedSizeBomb, '115master.user.js', { maxBytes: 128 }),
    /exceeds size limit/,
  )
})

test('validateUserscript accepts valid metadata with optional BOM/CRLF and rejects empty, oversized, or malformed scripts', () => {
  assert.equal(validateUserscript(`\uFEFF// ==UserScript==\r\n// @name 115Master\r\n// ==/UserScript==\r\nconsole.log(1)`).length > 0, true)
  assert.throws(() => validateUserscript(''), /empty/)
  assert.throws(() => validateUserscript(validUserscript, { maxBytes: 10 }), /exceeds maximum size/)
  assert.throws(() => validateUserscript('// ==UserScript==\n// @name missing end'), /metadata/)
  assert.throws(() => validateUserscript('// @name missing start\n// ==/UserScript=='), /metadata/)
  assert.throws(() => validateUserscript('// ==/UserScript==\n// ==UserScript=='), /metadata/)
  assert.throws(() => validateUserscript('<html>\n// ==UserScript==\n// ==/UserScript==\n</html>'), /metadata/)
  assert.equal(MAX_USERSCRIPT_BYTES, 10 * 1024 * 1024)
})

test('resolveR2Config validates required env vars and HTTPS URLs without echoing secrets', () => {
  const config = resolveR2Config({
    R2_ACCESS_KEY_ID: ' fixture-access-key ',
    R2_SECRET_ACCESS_KEY: ' fixture-secret-key ',
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com///',
    R2_BUCKET: '115master-pr-builds',
    R2_PUBLIC_BASE_URL: 'https://pr-builds.example.com///',
  })
  assert.deepEqual(config, {
    accessKeyId: 'fixture-access-key',
    secretAccessKey: 'fixture-secret-key',
    endpoint: 'https://account.r2.cloudflarestorage.com',
    bucket: '115master-pr-builds',
    publicBaseUrl: 'https://pr-builds.example.com',
  })
  assert.equal(buildPrScriptKey(472, '1234567890abcdef'.repeat(2).padEnd(40, '0')), 'pr/472/1234567/115master.user.js')
  assert.equal(buildPublicScriptUrl('https://pr-builds.example.com/', 'pr/472/1234567/115master.user.js'), 'https://pr-builds.example.com/pr/472/1234567/115master.user.js')

  assert.throws(
    () => resolveR2Config({}),
    (error) => {
      for (const key of REQUIRED_R2_ENV_KEYS)
        assert.ok(error.message.includes(key), `expected missing key ${key} in ${error.message}`)
      return true
    },
  )

  for (const badUrl of ['http://account.r2.cloudflarestorage.com', 'not-a-url', 'https://user:pass@account.r2.cloudflarestorage.com', 'https://account.r2.cloudflarestorage.com?foo=1']) {
    assert.throws(
      () => resolveR2Config({
        R2_ACCESS_KEY_ID: 'fixture-access-key',
        R2_SECRET_ACCESS_KEY: 'fixture-secret-key',
        R2_ENDPOINT: badUrl,
        R2_BUCKET: 'bucket',
        R2_PUBLIC_BASE_URL: 'https://pr-builds.example.com',
      }),
      error => /Invalid R2_ENDPOINT/.test(error.message) && !error.message.includes('fixture-secret-key') && !error.message.includes('pass'),
    )
    assert.throws(
      () => resolveR2Config({
        R2_ACCESS_KEY_ID: 'fixture-access-key',
        R2_SECRET_ACCESS_KEY: 'fixture-secret-key',
        R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
        R2_BUCKET: 'bucket',
        R2_PUBLIC_BASE_URL: badUrl,
      }),
      error => /Invalid R2_PUBLIC_BASE_URL/.test(error.message) && !error.message.includes('fixture-secret-key') && !error.message.includes('pass'),
    )
  }
})

test('signAwsV4Request matches the official AWS S3 PUT Object SigV4 reference vector', () => {
  const signed = signAwsV4Request({
    method: 'PUT',
    url: 'https://examplebucket.s3.amazonaws.com/test%24file.text',
    headers: {
      'date': 'Fri, 24 May 2013 00:00:00 GMT',
      'x-amz-storage-class': 'REDUCED_REDUNDANCY',
    },
    body: 'Welcome to Amazon S3.',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 's3',
    now: new Date('2013-05-24T00:00:00.000Z'),
  })

  assert.equal(signed.amzDate, '20130524T000000Z')
  assert.equal(signed.signedHeaders, 'date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class')
  assert.equal(signed.signature, '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
})

test('uploadToR2 sends signed PUT with userscript headers, no Content-Disposition, and never leaks secrets on errors', async () => {
  const requests = []
  const config = {
    accessKeyId: 'fixture-access-key-id',
    secretAccessKey: 'fixture-super-secret-value',
    endpoint: 'https://account.r2.cloudflarestorage.com',
    bucket: '115master-pr-builds',
    publicBaseUrl: 'https://pr-builds.example.com',
  }
  const key = 'pr/472/abcdef1/115master.user.js'

  const result = await uploadToR2({
    config,
    key,
    body: Buffer.from(validUserscript, 'utf8'),
    now: new Date('2026-12-18T00:00:00.000Z'),
    async fetchImpl(url, options) {
      requests.push({ url, options })
      return new Response(null, { status: 200 })
    },
  })

  assert.equal(result.key, key)
  assert.equal(result.publicUrl, 'https://pr-builds.example.com/pr/472/abcdef1/115master.user.js')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://account.r2.cloudflarestorage.com/115master-pr-builds/pr/472/abcdef1/115master.user.js')
  assert.equal(requests[0].options.method, 'PUT')
  assert.equal(requests[0].options.redirect, 'error')
  assert.equal(requests[0].options.headers['Content-Type'], 'text/javascript; charset=utf-8')
  assert.equal(requests[0].options.headers['Cache-Control'], 'public, max-age=31536000, immutable')
  assert.equal(
    Object.keys(requests[0].options.headers).some(name => name.toLowerCase() === 'content-disposition'),
    false,
  )
  assert.match(
    requests[0].options.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=fixture-access-key-id\/20261218\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  )
  assert.equal(Buffer.from(requests[0].options.body).toString('utf8'), validUserscript)

  await assert.rejects(
    () => uploadToR2({
      config,
      key,
      body: Buffer.from(validUserscript, 'utf8'),
      async fetchImpl() {
        return new Response('<Error><Message>fixture-super-secret-value fixture-access-key-id</Message></Error>', { status: 403 })
      },
    }),
    error => /HTTP 403/.test(error.message)
      && !error.message.includes(config.accessKeyId)
      && !error.message.includes(config.secretAccessKey),
  )
})
