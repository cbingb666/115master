const tokenBytes = 32
const ivBytes = 12
const tagBytes = 16
const maxPlaintextBytes = 64 * 1024
const invalidMessage = 'Invalid MCP bridge message'

export interface BridgeEnvelope {
  iv: string
  ciphertext: string
}

export function isPrivateIpv4(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 15)
    return false

  const octets = value.split('.')
  const numbers = octets.map(Number)
  if (octets.length !== 4 || numbers.some((number, index) =>
    !Number.isInteger(number) || number < 0 || number > 255 || String(number) !== octets[index],
  )) {
    return false
  }

  const [first, second] = numbers
  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes)
    binary += String.fromCharCode(byte)

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(value: unknown, minBytes: number, maxBytes: number) {
  if (typeof value !== 'string'
    || value.length < Math.ceil(minBytes * 4 / 3)
    || value.length > Math.ceil(maxBytes * 4 / 3)
    || /[^\w-]/.test(value)) {
    throw new Error(invalidMessage)
  }

  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
  if (encodeBase64Url(bytes) !== value)
    throw new Error(invalidMessage)

  return bytes
}

function importBridgeKey(token: string, usage: 'encrypt' | 'decrypt') {
  const bytes = decodeBase64Url(token, tokenBytes, tokenBytes)
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [usage])
}

function bridgeAlgorithm(iv: AesGcmParams['iv'], context: string): AesGcmParams {
  if (typeof context !== 'string')
    throw new TypeError(invalidMessage)

  return {
    name: 'AES-GCM',
    iv,
    tagLength: tagBytes * 8,
    additionalData: new TextEncoder().encode(context),
  }
}

export async function sealBridgeMessage(
  token: string,
  context: string,
  value: unknown,
): Promise<BridgeEnvelope> {
  try {
    const json = JSON.stringify(value)
    if (json === undefined || json.length > maxPlaintextBytes)
      throw new Error(invalidMessage)
    const plaintext = new TextEncoder().encode(json)
    if (plaintext.length > maxPlaintextBytes)
      throw new Error(invalidMessage)

    const iv = crypto.getRandomValues(new Uint8Array(ivBytes))
    const key = await importBridgeKey(token, 'encrypt')
    const ciphertext = await crypto.subtle.encrypt(bridgeAlgorithm(iv, context), key, plaintext)
    return { iv: encodeBase64Url(iv), ciphertext: encodeBase64Url(new Uint8Array(ciphertext)) }
  }
  catch {
    throw new Error(invalidMessage)
  }
}

export async function openBridgeMessage(
  token: string,
  context: string,
  value: unknown,
): Promise<unknown> {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new Error(invalidMessage)

    const keys = Object.keys(value)
    if (keys.length !== 2 || !keys.includes('iv') || !keys.includes('ciphertext'))
      throw new Error(invalidMessage)

    const envelope = value as Record<string, unknown>
    const iv = decodeBase64Url(envelope.iv, ivBytes, ivBytes)
    const ciphertext = decodeBase64Url(envelope.ciphertext, tagBytes, maxPlaintextBytes + tagBytes)
    const key = await importBridgeKey(token, 'decrypt')
    const plaintext = await crypto.subtle.decrypt(bridgeAlgorithm(iv, context), key, ciphertext)
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext))
  }
  catch {
    throw new Error(invalidMessage)
  }
}
