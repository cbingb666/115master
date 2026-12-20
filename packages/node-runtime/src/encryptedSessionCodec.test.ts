import { Buffer } from 'node:buffer'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface KeyringCall {
  service: string
  account: string
  options: unknown
}

const keyringState = vi.hoisted(() => ({
  secrets: new Map<string, Uint8Array>(),
  entries: [] as KeyringCall[],
  lastStoredCopy: undefined as Uint8Array | undefined,
  lastWrittenKey: undefined as Uint8Array | undefined,
  getError: undefined as Error | undefined,
  setError: undefined as Error | undefined,
  setCalls: 0,
}))

vi.mock('@napi-rs/keyring', () => ({
  AsyncEntry: class MockAsyncEntry {
    private readonly key: string

    constructor(service: string, account: string, options?: unknown) {
      this.key = `${service}:${account}`
      keyringState.entries.push({ service, account, options })
    }

    async getSecret(signal?: AbortSignal): Promise<Uint8Array | null> {
      expect(signal).toBeInstanceOf(AbortSignal)
      if (keyringState.getError)
        throw keyringState.getError
      const saved = keyringState.secrets.get(this.key)
      if (!saved)
        return null
      const copy = new Uint8Array(saved)
      keyringState.lastStoredCopy = copy
      return copy
    }

    async setSecret(secret: Uint8Array, signal?: AbortSignal): Promise<void> {
      expect(signal).toBeInstanceOf(AbortSignal)
      keyringState.setCalls++
      keyringState.lastWrittenKey = secret
      if (keyringState.setError)
        throw keyringState.setError
      keyringState.secrets.set(this.key, new Uint8Array(secret))
    }
  },
}))

const { createEncryptedSessionCodec } = await import('./encryptedSessionCodec.ts')

const KEYRING_SERVICE = '115master-mcp-playwright-session'

function accountFor(dataDir: string): string {
  return createHash('sha256').update(resolve(dataDir)).digest('hex')
}

function flipFirstByte(base64url: string): string {
  const bytes = Buffer.from(base64url, 'base64url')
  bytes[0] = bytes[0]! ^ 0xFF
  return bytes.toString('base64url')
}

describe('createEncryptedSessionCodec', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), '115-codec-test-'))
    keyringState.secrets.clear()
    keyringState.entries.length = 0
    keyringState.lastStoredCopy = undefined
    keyringState.lastWrittenKey = undefined
    keyringState.getError = undefined
    keyringState.setError = undefined
    keyringState.setCalls = 0
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('generates a keyring key per dataDir, encrypts with distinct IVs, and round-trips plaintext', async () => {
    const codec = createEncryptedSessionCodec(directory)
    const plaintext = JSON.stringify({ version: 1, revision: 'r1', cookies: [{ key: 'UID', value: 'secret-token' }] })

    const first = await codec.encode(plaintext)
    const second = await codec.encode(plaintext)

    expect(first).not.toContain('secret-token')
    expect(keyringState.setCalls).toBe(1)
    expect(keyringState.entries[0]).toEqual({
      service: KEYRING_SERVICE,
      account: accountFor(directory),
      options: { linux: { store: 'secret-service' } },
    })

    const parsedFirst = JSON.parse(first) as { version: number, iv: string, tag: string, ciphertext: string }
    const parsedSecond = JSON.parse(second) as { version: number, iv: string, tag: string, ciphertext: string }
    expect(parsedFirst.version).toBe(1)
    expect(parsedFirst.iv).not.toBe(parsedSecond.iv)
    expect(parsedFirst.ciphertext).not.toBe(parsedSecond.ciphertext)

    expect(await codec.decode(first)).toBe(plaintext)
    expect(await codec.decode(second)).toBe(plaintext)
    expect(keyringState.lastStoredCopy?.every(byte => byte === 0)).toBe(true)
  })

  it('binds ciphertext to dataDir via AAD even when two directories share the same key bytes', async () => {
    const dirA = join(directory, 'a')
    const dirB = join(directory, 'b')
    const sharedKey = randomBytes(32)
    keyringState.secrets.set(`${KEYRING_SERVICE}:${accountFor(dirA)}`, new Uint8Array(sharedKey))
    keyringState.secrets.set(`${KEYRING_SERVICE}:${accountFor(dirB)}`, new Uint8Array(sharedKey))

    const codecA = createEncryptedSessionCodec(dirA)
    const codecB = createEncryptedSessionCodec(dirB)
    const encrypted = await codecA.encode('{"session":"a"}')

    expect(await codecA.decode(encrypted)).toBe('{"session":"a"}')
    await expect(codecB.decode(encrypted)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)
  })

  it('rejects tampered ciphertext, auth tag, iv, extra fields, and malformed JSON', async () => {
    const codec = createEncryptedSessionCodec(directory)
    const encrypted = await codec.encode('{"cookie":"valid"}')
    const parsed = JSON.parse(encrypted) as { version: number, iv: string, tag: string, ciphertext: string }

    const tamperedPayloads = [
      JSON.stringify({ ...parsed, ciphertext: flipFirstByte(parsed.ciphertext) }),
      JSON.stringify({ ...parsed, tag: flipFirstByte(parsed.tag) }),
      JSON.stringify({ ...parsed, iv: flipFirstByte(parsed.iv) }),
      JSON.stringify({ ...parsed, version: 2 }),
      JSON.stringify({ ...parsed, extra: true }),
      'not-valid-json',
    ]
    for (const payload of tamperedPayloads)
      await expect(codec.decode(payload)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)
  })

  it('rejects decryption when the keyring key is missing, replaced, or has an invalid length', async () => {
    const codec = createEncryptedSessionCodec(directory)
    const encrypted = await codec.encode('{"cookie":"alpha"}')
    const slot = `${KEYRING_SERVICE}:${accountFor(directory)}`

    keyringState.secrets.set(slot, new Uint8Array(randomBytes(32)))
    await expect(codec.decode(encrypted)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)

    keyringState.secrets.delete(slot)
    const setCallsBeforeDecode = keyringState.setCalls
    await expect(codec.decode(encrypted)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)
    expect(keyringState.setCalls).toBe(setCallsBeforeDecode)

    keyringState.secrets.set(slot, new Uint8Array(16))
    await expect(codec.decode(encrypted)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)
    await expect(codec.encode('{"cookie":"beta"}')).rejects.toThrow(/^Cannot access the 115 session keyring$/)
  })

  it('wipes generated key material on setSecret failure and masks keyring backend errors', async () => {
    const codec = createEncryptedSessionCodec(directory)
    keyringState.setError = new Error('secret-service unavailable')

    await expect(codec.encode('{"cookie":"alpha"}')).rejects.toThrow(/^Cannot access the 115 session keyring$/)
    expect(keyringState.lastWrittenKey).toBeDefined()
    expect(keyringState.lastWrittenKey?.every(byte => byte === 0)).toBe(true)

    keyringState.setError = undefined
    const encrypted = await codec.encode('{"cookie":"alpha"}')
    keyringState.getError = new Error('dbus timeout')
    await expect(codec.decode(encrypted)).rejects.toThrow(/^Cannot decrypt the saved 115 session$/)
  })
})
