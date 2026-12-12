import { Drive115Error, Drive115ErrorCode } from './error.ts'
import { modPow } from './modPow.ts'

const blockSize = 128

export class Rsa115 {
  private readonly n = BigInt('0x8686980c0f5a24c4b9d43020cd2c22703ff3f450756529058b1cf88f09b8602136477198a6e2683149659bd122c33592fdb5ad47944ad1ea4d36c6b172aad6338c3bb6ac6227502d010993ac967d1aef00f0c8e038de2e4d3bc2ec368af2e9f10a6f1eda4f7262f136420c07c331b871bf139f74f3010e3c4fe57df3afb71683')
  private readonly e = 65537n

  a2hex(byteArray: number[]): string {
    let hexString = ''
    let nextHexByte: string
    for (let i = 0; i < byteArray.length; i++) {
      nextHexByte = byteArray[i].toString(16)
      if (nextHexByte.length < 2) {
        nextHexByte = `0${nextHexByte}`
      }
      hexString += nextHexByte
    }
    return hexString
  }

  hex2a(hex: string): string {
    let str = ''
    for (let i = 0; i < hex.length; i += 2) {
      str += String.fromCharCode(parseInt(hex.substr(i, 2), 16))
    }
    return str
  }

  pkcs1pad2(s: string, n: number): bigint | null {
    if (n < s.length + 11) {
      return null
    }
    const ba: number[] = []
    let pos = n
    let i = s.length - 1

    while (i >= 0 && pos > 0) {
      ba[--pos] = s.charCodeAt(i--)
    }
    ba[--pos] = 0
    while (pos > 2) {
      ba[--pos] = 0xFF
    }
    ba[--pos] = 2
    ba[--pos] = 0

    const c = this.a2hex(ba)
    return BigInt(`0x${c}`)
  }

  pkcs1unpad2(a: bigint): string {
    /** BigInt 会丢失前导零。先还原定长块，再检查类型、至少 8 字节的填充和分隔符。 */
    const block = this.hex2a(a.toString(16).padStart(blockSize * 2, '0'))
    const type = block.charCodeAt(1)
    const separator = block.indexOf('\0', 2)
    if (block.length !== blockSize || block.charCodeAt(0) !== 0 || separator < 10
      || (type !== 1 && type !== 2) || (type === 1 && block.slice(2, separator) !== '\xFF'.repeat(separator - 2))) {
      throw new Drive115Error('下载响应的 RSA 填充无效', Drive115ErrorCode.DecodeError)
    }
    return block.slice(separator + 1)
  }

  encrypt(text: string): string {
    const m = this.pkcs1pad2(text, blockSize)
    if (!m)
      throw new Error('pkcs1pad2 failed')
    return modPow(m, this.e, this.n).toString(16).padStart(blockSize * 2, '0')
  }

  decrypt(text: string): string {
    if (text.length !== blockSize)
      throw new Drive115Error('下载响应的 RSA 密文长度无效', Drive115ErrorCode.DecodeError)
    const bytes = Array.from(text, byte => byte.charCodeAt(0))
    const cipher = BigInt(`0x${this.a2hex(bytes)}`)
    if (cipher >= this.n)
      throw new Drive115Error('下载响应的 RSA 密文无效', Drive115ErrorCode.DecodeError)
    return this.pkcs1unpad2(modPow(cipher, this.e, this.n))
  }
}
