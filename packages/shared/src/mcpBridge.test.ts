// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { isPrivateIpv4, openBridgeMessage, sealBridgeMessage } from './mcpBridge'

const token = 'A'.repeat(43)
const otherToken = `B${token.slice(1)}`
const context = '115master-mcp:bridge:v1:http://192.168.1.2:3000:test:request'
const invalidMessage = 'Invalid MCP bridge message'

describe('isPrivateIpv4', () => {
  it.each(['10.0.0.0', '172.16.0.0', '172.31.255.255', '192.168.255.255'])(
    'accepts the RFC1918 address %s',
    ip => expect(isPrivateIpv4(ip)).toBe(true),
  )

  it.each([
    '172.15.0.1',
    '172.32.0.1',
    '192.169.1.1',
    '127.0.0.1',
    '192.168.001.1',
    '192.168.256.1',
    '192.168.1.1\n',
    '192.168.1',
    '192.168.1.1:80',
    'localhost',
    '::ffff:192.168.1.1',
    null,
  ])('rejects %j', ip => expect(isPrivateIpv4(ip)).toBe(false))
})

describe('mCP bridge message', () => {
  it('round-trips JSON with fresh IVs for each message', async () => {
    const value = { title: '示例', files: ['sample.txt', null] }
    const first = await sealBridgeMessage(token, context, value)
    const second = await sealBridgeMessage(token, context, value)
    expect(first.iv).toMatch(/^[\w-]{16}$/)
    expect(second.iv).not.toBe(first.iv)
    expect(second.ciphertext).not.toBe(first.ciphertext)
    await expect(openBridgeMessage(token, context, first)).resolves.toEqual(value)
  })

  it('rejects a changed ciphertext, key, or context', async () => {
    const envelope = await sealBridgeMessage(token, context, 'sample')
    const changed = {
      ...envelope,
      ciphertext: `${envelope.ciphertext[0] === 'A' ? 'B' : 'A'}${envelope.ciphertext.slice(1)}`,
    }
    await expect(openBridgeMessage(token, context, changed)).rejects.toThrow(invalidMessage)
    await expect(openBridgeMessage(otherToken, context, envelope)).rejects.toThrow(invalidMessage)
    await expect(openBridgeMessage(token, context.replace(/request$/, 'response'), envelope))
      .rejects
      .toThrow(invalidMessage)
  })

  it('rejects noncanonical tokens and malformed or oversized envelopes', async () => {
    const envelope = await sealBridgeMessage(token, context, 'sample')
    await expect(sealBridgeMessage(`${token.slice(1)}B`, context, 'sample'))
      .rejects
      .toThrow(invalidMessage)
    await expect(openBridgeMessage(token, context, { ...envelope, iv: 'invalid' }))
      .rejects
      .toThrow(invalidMessage)
    await expect(openBridgeMessage(token, context, { ...envelope, ciphertext: 'A'.repeat(90_000) }))
      .rejects
      .toThrow(invalidMessage)
    await expect(openBridgeMessage(token, context, { ...envelope, unexpected: 1 }))
      .rejects
      .toThrow(invalidMessage)
  })

  it('bounds the JSON size in UTF-8 bytes', async () => {
    const value = 'a'.repeat(65_534)
    const envelope = await sealBridgeMessage(token, context, value)
    await expect(openBridgeMessage(token, context, envelope)).resolves.toBe(value)
    await expect(sealBridgeMessage(token, context, '示'.repeat(21_845)))
      .rejects
      .toThrow(invalidMessage)
  })
})
