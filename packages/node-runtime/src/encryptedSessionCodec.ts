import type { SessionSnapshotCodec } from './sessionStore.ts'
import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { z } from 'zod'

/** Keep the keyring and authenticated data identifiers compatible with existing snapshots. */
const keyringService = '115master-mcp-playwright-session'
const keySize = 32
const ivSize = 12
const tagSize = 16
const encryptedSnapshot = z.object({
  version: z.literal(1),
  iv: z.base64url().length(16),
  tag: z.base64url().length(22),
  ciphertext: z.base64url().min(1),
}).strict()

export function createEncryptedSessionCodec(dataDir: string): SessionSnapshotCodec {
  const account = createHash('sha256').update(resolve(dataDir)).digest('hex')
  const context = Buffer.from(`${keyringService}:v1:${account}`)

  async function getKey(createIfMissing: boolean): Promise<Buffer | undefined> {
    try {
      const { AsyncEntry } = await import('@napi-rs/keyring')
      const entry = new AsyncEntry(keyringService, account, { linux: { store: 'secret-service' } })
      const signal = AbortSignal.timeout(10_000)
      const stored = await entry.getSecret(signal)
      if (stored !== null) {
        try {
          if (stored.length !== keySize)
            throw new Error('Invalid encryption key')
          return Buffer.from(stored)
        }
        finally {
          stored.fill(0)
        }
      }
      if (!createIfMissing)
        return

      const key = randomBytes(keySize)
      try {
        await entry.setSecret(key, signal)
        return key
      }
      catch (error) {
        key.fill(0)
        throw error
      }
    }
    catch {
      throw new Error('Cannot access the 115 session keyring')
    }
  }

  return {
    async encode(plaintext) {
      const key = await getKey(true)
      if (!key)
        throw new Error('Cannot access the 115 session keyring')
      try {
        const iv = randomBytes(ivSize)
        const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagSize })
        cipher.setAAD(context)
        const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
        return JSON.stringify({
          version: 1,
          iv: iv.toString('base64url'),
          tag: cipher.getAuthTag().toString('base64url'),
          ciphertext: ciphertext.toString('base64url'),
        })
      }
      finally {
        key.fill(0)
      }
    },
    async decode(ciphertext) {
      try {
        const snapshot = encryptedSnapshot.parse(JSON.parse(ciphertext))
        const key = await getKey(false)
        if (!key)
          throw new Error('Missing encryption key')
        try {
          const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(snapshot.iv, 'base64url'), { authTagLength: tagSize })
          decipher.setAAD(context)
          decipher.setAuthTag(Buffer.from(snapshot.tag, 'base64url'))
          return Buffer.concat([decipher.update(Buffer.from(snapshot.ciphertext, 'base64url')), decipher.final()]).toString('utf8')
        }
        finally {
          key.fill(0)
        }
      }
      catch {
        throw new Error('Cannot decrypt the saved 115 session')
      }
    },
  }
}
