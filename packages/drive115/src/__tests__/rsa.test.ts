import { Buffer } from 'node:buffer'
import { generateKeyPairSync, privateEncrypt } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115ErrorCode } from '../core/error.ts'
import { Rsa115 } from '../core/rsa.ts'

describe('115 下载密文', () => {
  const rsa = new Rsa115()
  const crypto = new Crypto115()

  it('保持固定请求的加密结果', () => {
    expect(rsa.encrypt('example')).toBe('51ef71b9503c2bf86040dd74c7d7acf90afd79a744fa3045901d0bb46366f5f8b61fbb668ed3813719b09107d946e2dd9d175c7b902b55b2fda91a2e0765c418c7449813b76b44a733f94356bf2dd2add7243d2c4b3f388bd252d4c0f054d2fc37a5c7988d347eb4605ce529b5fe7950ae4841d11883bac63e7ea3b03b9247fe')
  })

  it('用临时生成的密钥对验证多块下载响应', () => {
    const pair = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const n = pair.publicKey.export({ format: 'jwk' }).n!
    const decoder = new Crypto115()
    const publicKey = new Rsa115()
    Object.defineProperty(publicKey, 'n', { value: BigInt(`0x${Buffer.from(n, 'base64url').toString('hex')}`) })
    Object.defineProperty(decoder, 'rsa', { value: publicKey })

    const payload = JSON.stringify({ name: 'example'.repeat(25) })
    const key = decoder.m115_encode('example', '1700000000').key
    const seed = Array.from({ length: 16 }, (_, index) => index)
    const encrypted = decoder.symEncode(decoder.stringToBytes(payload), payload.length, key, seed)
    const bytes = Buffer.from([...seed, ...encrypted])
    const blocks = []
    for (let offset = 0; offset < bytes.length; offset += 117)
      blocks.push(privateEncrypt(pair.privateKey, bytes.subarray(offset, offset + 117)))
    expect(decoder.m115_decode(Buffer.concat(blocks).toString('base64'), key)).toBe(payload)
  })

  it('按首个填充分隔符解包，保留正文中的零字节', () => {
    const payload = 'a\0b'
    expect(rsa.pkcs1unpad2(rsa.pkcs1pad2(payload, 128)!)).toBe(payload)
    expect(rsa.pkcs1unpad2(BigInt(`0x0001${'ff'.repeat(122)}00610062`))).toBe(payload)
  })

  it.each([
    `0001${'ff'.repeat(126)}`,
    `0002${'fe'.repeat(7)}00${'aa'.repeat(118)}`,
    `0003${'ff'.repeat(124)}0061`,
    `0001${'fe'.repeat(124)}0061`,
  ])('拒绝损坏的填充块 %#', (hex) => {
    expect(() => rsa.pkcs1unpad2(BigInt(`0x${hex}`))).toThrow(expect.objectContaining({ code: Drive115ErrorCode.DecodeError }))
  })

  it.each(['', '??', btoa('abc'), btoa('A'.repeat(128)), btoa('\0'.repeat(128))])('拒绝损坏或截断的响应 %#', (data) => {
    expect(() => crypto.m115_decode(data, [])).toThrow(expect.objectContaining({ code: Drive115ErrorCode.DecodeError }))
  })
})
