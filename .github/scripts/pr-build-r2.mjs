import { Buffer } from 'node:buffer'
import { createHash, createHmac } from 'node:crypto'
import { env as processEnv } from 'node:process'
import { crc32, inflateRawSync } from 'node:zlib'

export const USERSCRIPT_FILENAME = '115master.user.js'
export const MAX_USERSCRIPT_BYTES = 10 * 1024 * 1024
export const REQUIRED_R2_ENV_KEYS = [
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_ENDPOINT',
  'R2_BUCKET',
  'R2_PUBLIC_BASE_URL',
]

const R2_REGION = 'auto'
const R2_SERVICE = 's3'
const R2_UPLOAD_TIMEOUT_MS = 30_000
const USERSCRIPT_CONTENT_TYPE = 'text/javascript; charset=utf-8'
const USERSCRIPT_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const EOCD_SIGNATURE = 0x06054B50
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064B50
const ZIP64_EOCD_SIGNATURE = 0x06064B50
const CENTRAL_DIR_SIGNATURE = 0x02014B50
const LOCAL_HEADER_SIGNATURE = 0x04034B50
const ZIP64_EXTRA_ID = 0x0001
const ZIP_METHOD_STORE = 0
const ZIP_METHOD_DEFLATE = 8

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest()
}

function encodeRfc3986(segment) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
}

function toBuffer(data, label, { allowString = false } = {}) {
  if (allowString && typeof data === 'string')
    return Buffer.from(data, 'utf8')
  if (Buffer.isBuffer(data))
    return data
  if (data instanceof ArrayBuffer)
    return Buffer.from(data)
  if (ArrayBuffer.isView(data))
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  throw new Error(`Invalid ${label}: expected binary payload`)
}

function toSafeZipNumber(value) {
  const num = Number(value)
  if (!Number.isSafeInteger(num) || num < 0)
    throw new Error('Invalid ZIP archive: integer overflow')
  return num
}

function parseHttpsUrl(raw, name) {
  let url
  try {
    url = new URL(raw)
  }
  catch {
    throw new Error(`Invalid ${name}: must be a valid https:// URL`)
  }
  if (url.protocol !== 'https:' || !url.hostname)
    throw new Error(`Invalid ${name}: must use https://`)
  if (url.username || url.password || url.search || url.hash)
    throw new Error(`Invalid ${name}: must not include credentials, query, or hash`)
  return url
}

function normalizeHttpsBaseUrl(raw, name) {
  return parseHttpsUrl(raw, name).href.replace(/\/+$/, '')
}

export function tryParsePublicBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim())
    return null
  try {
    return normalizeHttpsBaseUrl(raw.trim(), 'R2_PUBLIC_BASE_URL')
  }
  catch {
    return null
  }
}

export function resolveR2Config(sourceEnv = processEnv) {
  const values = Object.fromEntries(
    REQUIRED_R2_ENV_KEYS.map(key => [key, typeof sourceEnv[key] === 'string' ? sourceEnv[key].trim() : '']),
  )
  const missing = REQUIRED_R2_ENV_KEYS.filter(key => !values[key])
  if (missing.length > 0)
    throw new Error(`Missing required R2 environment variables: ${missing.join(', ')}`)

  const endpoint = normalizeHttpsBaseUrl(values.R2_ENDPOINT, 'R2_ENDPOINT')
  const publicBaseUrl = normalizeHttpsBaseUrl(values.R2_PUBLIC_BASE_URL, 'R2_PUBLIC_BASE_URL')
  const bucket = values.R2_BUCKET
  if (/[\\/?#\s]/.test(bucket) || bucket.includes('..'))
    throw new Error('Invalid R2_BUCKET: contains disallowed characters')

  return {
    accessKeyId: values.R2_ACCESS_KEY_ID,
    secretAccessKey: values.R2_SECRET_ACCESS_KEY,
    endpoint,
    bucket,
    publicBaseUrl,
  }
}

export function buildPrScriptKey(prNumber, buildSha) {
  return `pr/${prNumber}/${buildSha.slice(0, 7)}/${USERSCRIPT_FILENAME}`
}

export function buildPublicScriptUrl(publicBaseUrl, key) {
  return `${publicBaseUrl.replace(/\/+$/, '')}/${key}`
}

function assertSafeZipEntryPath(entryPath) {
  if (!entryPath || entryPath.includes('\0') || entryPath.includes('\\') || entryPath.startsWith('/'))
    throw new Error(`Unsafe ZIP entry path: ${entryPath}`)
  if (entryPath.split('/').some(segment => segment === '..' || segment === '.'))
    throw new Error(`Unsafe ZIP entry path: ${entryPath}`)
}

function readEndOfCentralDirectory(buffer) {
  if (buffer.length < 22)
    throw new Error('Invalid ZIP archive: file is too small')

  const minOffset = Math.max(0, buffer.length - 22 - 0xFFFF)
  let eocdOffset = -1
  for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      const commentLength = buffer.readUInt16LE(offset + 20)
      if (offset + 22 + commentLength === buffer.length) {
        eocdOffset = offset
        break
      }
    }
  }
  if (eocdOffset < 0)
    throw new Error('Invalid ZIP archive: missing end of central directory')

  let diskNumber = buffer.readUInt16LE(eocdOffset + 4)
  let cdStartDisk = buffer.readUInt16LE(eocdOffset + 6)
  let entryCount = buffer.readUInt16LE(eocdOffset + 10)
  let cdSize = buffer.readUInt32LE(eocdOffset + 12)
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16)
  let cdBound = eocdOffset

  if (diskNumber === 0xFFFF || cdStartDisk === 0xFFFF || entryCount === 0xFFFF
    || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
    const locatorOffset = eocdOffset - 20
    if (locatorOffset < 0 || buffer.readUInt32LE(locatorOffset) !== ZIP64_EOCD_LOCATOR_SIGNATURE)
      throw new Error('Invalid ZIP archive: missing ZIP64 end of central directory locator')
    if (buffer.readUInt32LE(locatorOffset + 4) !== 0 || buffer.readUInt32LE(locatorOffset + 16) !== 1)
      throw new Error('Invalid ZIP archive: multi-disk ZIP64 archives are not supported')

    const zip64Offset = toSafeZipNumber(buffer.readBigUInt64LE(locatorOffset + 8))
    if (zip64Offset + 56 > locatorOffset || buffer.readUInt32LE(zip64Offset) !== ZIP64_EOCD_SIGNATURE)
      throw new Error('Invalid ZIP archive: invalid ZIP64 end of central directory')

    diskNumber = buffer.readUInt32LE(zip64Offset + 16)
    cdStartDisk = buffer.readUInt32LE(zip64Offset + 20)
    entryCount = toSafeZipNumber(buffer.readBigUInt64LE(zip64Offset + 32))
    cdSize = toSafeZipNumber(buffer.readBigUInt64LE(zip64Offset + 40))
    cdOffset = toSafeZipNumber(buffer.readBigUInt64LE(zip64Offset + 48))
    cdBound = zip64Offset
  }

  if (diskNumber !== 0 || cdStartDisk !== 0)
    throw new Error('Invalid ZIP archive: multi-disk archives are not supported')
  if (cdOffset + cdSize > cdBound || entryCount * 46 > cdSize)
    throw new Error('Invalid ZIP archive: corrupt central directory bounds')

  return { entryCount, cdOffset, cdEnd: cdOffset + cdSize }
}

function resolveZip64EntryFields(extra, fields) {
  let { uncompressedSize, compressedSize, localHeaderOffset } = fields
  const needUncompressed = uncompressedSize === 0xFFFFFFFF
  const needCompressed = compressedSize === 0xFFFFFFFF
  const needOffset = localHeaderOffset === 0xFFFFFFFF
  if (!needUncompressed && !needCompressed && !needOffset)
    return fields

  for (let pos = 0; pos + 4 <= extra.length;) {
    const headerId = extra.readUInt16LE(pos)
    const dataSize = extra.readUInt16LE(pos + 2)
    const dataStart = pos + 4
    const dataEnd = dataStart + dataSize
    if (dataEnd > extra.length)
      throw new Error('Invalid ZIP archive: corrupt extra field')

    if (headerId === ZIP64_EXTRA_ID) {
      let cursor = dataStart
      const readField = () => {
        if (cursor + 8 > dataEnd)
          throw new Error('Invalid ZIP archive: truncated ZIP64 extra field')
        const value = toSafeZipNumber(extra.readBigUInt64LE(cursor))
        cursor += 8
        return value
      }
      if (needUncompressed)
        uncompressedSize = readField()
      if (needCompressed)
        compressedSize = readField()
      if (needOffset)
        localHeaderOffset = readField()
      return { uncompressedSize, compressedSize, localHeaderOffset }
    }
    pos = dataEnd
  }

  throw new Error('Invalid ZIP archive: missing ZIP64 extra field')
}

function findCentralDirectoryEntry(buffer, { entryCount, cdOffset, cdEnd }, targetName) {
  let offset = cdOffset
  let match = null
  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > cdEnd || buffer.readUInt32LE(offset) !== CENTRAL_DIR_SIGNATURE)
      throw new Error('Invalid ZIP archive: corrupt central directory entry')

    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const expectedCrc = buffer.readUInt32LE(offset + 16)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const entryEnd = offset + 46 + nameLength + extraLength + commentLength
    if (entryEnd > cdEnd)
      throw new Error('Invalid ZIP archive: central directory entry exceeds bounds')

    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    assertSafeZipEntryPath(name)

    if (name === targetName) {
      if (match)
        throw new Error(`Invalid ZIP archive: duplicate entry ${targetName}`)
      const extra = buffer.subarray(offset + 46 + nameLength, offset + 46 + nameLength + extraLength)
      const sizes = resolveZip64EntryFields(extra, {
        uncompressedSize: buffer.readUInt32LE(offset + 24),
        compressedSize: buffer.readUInt32LE(offset + 20),
        localHeaderOffset: buffer.readUInt32LE(offset + 42),
      })
      match = { flags, method, expectedCrc, ...sizes }
    }

    offset = entryEnd
  }

  if (!match)
    throw new Error(`Missing ${targetName} in PR test build ZIP archive`)
  return match
}

export function extractZipFile(zipData, targetName = USERSCRIPT_FILENAME, { maxBytes = MAX_USERSCRIPT_BYTES } = {}) {
  const buffer = toBuffer(zipData, 'ZIP archive')
  const directory = readEndOfCentralDirectory(buffer)
  const match = findCentralDirectoryEntry(buffer, directory, targetName)

  if ((match.flags & 0x0001) !== 0)
    throw new Error(`Invalid ZIP archive: ${targetName} is encrypted`)
  if (match.uncompressedSize === 0)
    throw new Error(`Extracted ${targetName} is empty`)
  if (match.uncompressedSize > maxBytes)
    throw new Error(`Extracted ${targetName} exceeds size limit (${maxBytes} bytes)`)

  const lfhOffset = match.localHeaderOffset
  if (lfhOffset + 30 > directory.cdOffset || buffer.readUInt32LE(lfhOffset) !== LOCAL_HEADER_SIGNATURE)
    throw new Error('Invalid ZIP archive: corrupt local file header')

  const lfhNameLength = buffer.readUInt16LE(lfhOffset + 26)
  const lfhExtraLength = buffer.readUInt16LE(lfhOffset + 28)
  const dataStart = lfhOffset + 30 + lfhNameLength + lfhExtraLength
  const dataEnd = dataStart + match.compressedSize
  if (dataEnd > directory.cdOffset)
    throw new Error('Invalid ZIP archive: local file data exceeds bounds')

  const lfhName = buffer.subarray(lfhOffset + 30, lfhOffset + 30 + lfhNameLength).toString('utf8')
  if (lfhName !== targetName)
    throw new Error('Invalid ZIP archive: local file header name mismatch')

  const compressed = buffer.subarray(dataStart, dataEnd)
  let content
  if (match.method === ZIP_METHOD_STORE) {
    if (compressed.length !== match.uncompressedSize)
      throw new Error('Invalid ZIP archive: stored entry size mismatch')
    content = Buffer.from(compressed)
  }
  else if (match.method === ZIP_METHOD_DEFLATE) {
    try {
      content = inflateRawSync(compressed, { maxOutputLength: maxBytes })
    }
    catch (error) {
      if (error?.code === 'ERR_BUFFER_TOO_LARGE')
        throw new Error(`Extracted ${targetName} exceeds size limit (${maxBytes} bytes)`)
      throw new Error(`Invalid ZIP archive: failed to decompress ${targetName}`)
    }
  }
  else {
    throw new Error(`Unsupported ZIP compression method: ${match.method}`)
  }

  if (content.length !== match.uncompressedSize)
    throw new Error('Invalid ZIP archive: uncompressed size mismatch')
  if (crc32(content) !== match.expectedCrc)
    throw new Error(`Invalid ZIP archive: CRC32 mismatch for ${targetName}`)

  return content
}

export function validateUserscript(content, { maxBytes = MAX_USERSCRIPT_BYTES } = {}) {
  const buffer = toBuffer(content, 'userscript', { allowString: true })

  if (buffer.length === 0)
    throw new Error('Userscript content is empty')
  if (buffer.length > maxBytes)
    throw new Error(`Userscript exceeds maximum size (${maxBytes} bytes)`)

  const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
  const startMatch = /^\s*\/\/ ==UserScript==[ \t]*(?:\r?\n|$)/.exec(text)
  const endMatch = /^\/\/ ==\/UserScript==[ \t]*\r?$/m.exec(text)
  if (!startMatch || !endMatch || endMatch.index < startMatch.index + startMatch[0].length)
    throw new Error('Userscript is missing valid ==UserScript== metadata header and footer')

  return buffer
}

export function signAwsV4Request({
  method,
  url,
  headers = {},
  body,
  accessKeyId,
  secretAccessKey,
  region = R2_REGION,
  service = R2_SERVICE,
  now = new Date(),
}) {
  const parsedUrl = new URL(url)
  const bodyBuffer = toBuffer(body, 'request body', { allowString: true })
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = sha256Hex(bodyBuffer)

  const normalizedHeaders = new Map()
  for (const [key, value] of Object.entries(headers))
    normalizedHeaders.set(key.toLowerCase(), String(value).trim().replace(/ +/g, ' '))
  normalizedHeaders.set('host', parsedUrl.host)
  normalizedHeaders.set('x-amz-content-sha256', payloadHash)
  normalizedHeaders.set('x-amz-date', amzDate)

  const sortedEntries = [...normalizedHeaders.entries()].sort(([a], [b]) => compareAscii(a, b))
  const canonicalHeaders = sortedEntries.map(([key, value]) => `${key}:${value}\n`).join('')
  const signedHeaders = sortedEntries.map(([key]) => key).join(';')
  const canonicalQuery = [...parsedUrl.searchParams.entries()]
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)])
    .sort(([k1, v1], [k2, v2]) => (k1 === k2 ? compareAscii(v1, v2) : compareAscii(k1, k2)))
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
  const canonicalRequest = [
    method.toUpperCase(),
    parsedUrl.pathname || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n')

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, service)
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  return {
    authorization,
    amzDate,
    payloadHash,
    signedHeaders,
    signature,
  }
}

export async function uploadToR2({
  config,
  key,
  body,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const endpointUrl = parseHttpsUrl(config.endpoint, 'R2_ENDPOINT')
  const baseSegments = endpointUrl.pathname.split('/').filter(Boolean).map(seg => encodeRfc3986(decodeURIComponent(seg)))
  const keySegments = key.split('/').filter(Boolean).map(encodeRfc3986)
  const canonicalUri = `/${[...baseSegments, encodeRfc3986(config.bucket), ...keySegments].join('/')}`
  const requestUrl = `${endpointUrl.origin}${canonicalUri}`
  const bodyBuffer = toBuffer(body, 'upload body', { allowString: true })
  const objectHeaders = {
    'Cache-Control': USERSCRIPT_CACHE_CONTROL,
    'Content-Type': USERSCRIPT_CONTENT_TYPE,
  }

  const signed = signAwsV4Request({
    method: 'PUT',
    url: requestUrl,
    headers: objectHeaders,
    body: bodyBuffer,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: R2_REGION,
    service: R2_SERVICE,
    now,
  })

  const response = await fetchImpl(requestUrl, {
    method: 'PUT',
    headers: {
      ...objectHeaders,
      'Authorization': signed.authorization,
      'x-amz-content-sha256': signed.payloadHash,
      'x-amz-date': signed.amzDate,
    },
    body: bodyBuffer,
    redirect: 'error',
    signal: AbortSignal.timeout(R2_UPLOAD_TIMEOUT_MS),
  })
  try {
    if (!response.ok)
      throw new Error(`R2 upload failed with HTTP ${response.status} for key ${key}`)
  }
  finally {
    await response.body?.cancel?.().catch(() => {})
  }

  return {
    key,
    publicUrl: buildPublicScriptUrl(config.publicBaseUrl, key),
  }
}
