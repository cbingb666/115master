import { sha1 } from '@noble/hashes/sha1'
import { bytesToHex } from '@noble/hashes/utils'
import md5 from 'blueimp-md5'

/** Wire constants for the 115 upload protocol (see docs/upload-protocol.md). */
const key = Uint8Array.from([251, 26, 25, 214, 82, 245, 170, 247, 188, 101, 29, 15, 105, 191, 66, 47])
const iv = Uint8Array.from([105, 191, 66, 47, 73, 150, 5, 80, 160, 173, 68, 236, 52, 70, 203, 76])
const publicKey = Uint8Array.from([29, 3, 14, 128, 161, 120, 220, 238, 206, 205, 163, 119, 222, 18, 141, 142, 217, 221, 207, 85, 174, 97, 237, 70, 234, 18, 26, 28, 252, 129])
const encoder = new TextEncoder()

export async function encode(payload: Record<string, string | number>) {
  const timestamp = Math.floor(Date.now() / 1000)
  const version = '36.2.28'
  const { userkey, ...params } = payload
  const fields = { appid: 0, appversion: version, sign_key: '', sign_val: '', topupload: 'true', ...params, t: timestamp }
  const hash = (value: string) => bytesToHex(sha1(encoder.encode(value)))
  const sig = hash(`${userkey}${hash(`${payload.userid}${payload.fileid}${payload.target}0`)}000000`).toUpperCase()
  const token = md5(`Qclm8MGWUv59TnrR0XPg${payload.fileid}${payload.filesize}${fields.sign_key}${fields.sign_val}${payload.userid}${timestamp}${md5(String(payload.userid))}${version}`)
  const query = new URLSearchParams(Object.entries({ ...fields, sig, token }).filter(([, value]) => value != null && value !== '').sort(([a], [b]) => a < b ? -1 : 1).map(([name, value]) => [name, String(value)]))
  const ticket = new Uint8Array(48)
  ticket.set(publicKey.subarray(0, 15))
  ticket[16] = 115
  new DataView(ticket.buffer).setUint32(20, timestamp, true)
  ticket.set(publicKey.subarray(15), 24)
  ticket[40] = 1
  let crc = 0xFFFFFFFF
  for (const byte of [...encoder.encode('^j>WD3Kr?J2gLFjD4W2y@'), ...ticket.subarray(0, 44)]) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0)
  }
  new DataView(ticket.buffer).setUint32(44, (crc ^ 0xFFFFFFFF) >>> 0, true)
  const aes = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt'])
  const plain = encoder.encode(query.toString())
  const body = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, aes, plain)
  return {
    agent: `Mozilla/5.0 115disk/${version} 115Browser/${version} 115wangpan_android/${version}`,
    ticket: btoa(String.fromCharCode(...ticket)),
    body: plain.length % 16 === 0 ? body.slice(0, -16) : body,
  }
}

export async function decode(response: Response): Promise<unknown> {
  const data = new Uint8Array(await response.arrayBuffer())
  if (data[0] === 123)
    return JSON.parse(new TextDecoder().decode(data))
  const aes = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt', 'decrypt'])
  /** Append a valid padding block to decode responses with optional PKCS#7 padding. */
  const ciphertext = data.slice(0, data.length - data.length % 16)
  if (!ciphertext.length)
    throw new Error('上传初始化响应为空')
  const padding = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: ciphertext.slice(-16) }, aes, new Uint8Array()))
  const joined = new Uint8Array(ciphertext.length + 16)
  joined.set(ciphertext)
  joined.set(padding, ciphertext.length)
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aes, joined))
  const output: number[] = []
  let cursor = 0
  while (cursor + 2 < plain.length) {
    const length = plain[cursor] | (plain[cursor + 1] << 8)
    cursor += 2
    if (!length)
      break
    const end = cursor + length
    if (end > plain.length)
      break /** Trailing padding is not a compressed block. */
    const block: number[] = []
    const read = () => {
      if (cursor >= end)
        throw new Error('上传响应压缩块不完整')
      return plain[cursor++]
    }
    const extend = (initial: number) => {
      let size = initial
      if (initial === 15) {
        let byte = 255
        while (byte === 255) {
          byte = read()
          size += byte
        }
      }
      return size
    }
    // read() advances cursor and bounds-checks each byte.
    // eslint-disable-next-line no-unmodified-loop-condition
    while (cursor < end) {
      const token = read()
      const literals = extend(token >>> 4)
      if (block.length + literals > 8192)
        throw new Error('上传响应压缩块过大')
      for (let i = 0; i < literals; i++)
        block.push(read())
      if (cursor === end)
        break
      const distance = read() | (read() << 8)
      const count = extend(token & 15) + 4
      if (!distance || distance > block.length || block.length + count > 8192)
        throw new Error('上传响应压缩块无效')
      for (let i = 0; i < count; i++)
        block.push(block[block.length - distance])
    }
    output.push(...block)
    if (output.length > 1024 * 1024)
      throw new Error('上传初始化响应过大')
  }
  return JSON.parse(new TextDecoder().decode(new Uint8Array(output)))
}
