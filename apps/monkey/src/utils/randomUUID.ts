/** 局域网 HTTP 下没有 randomUUID，仍可使用 getRandomValues 生成 UUID v4。 */
export function randomUUID(): string {
  if (typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte, index) => {
    if (index === 6)
      byte = (byte & 0x0F) | 0x40
    else if (index === 8)
      byte = (byte & 0x3F) | 0x80
    const prefix = [4, 6, 8, 10].includes(index) ? '-' : ''
    return `${prefix}${byte.toString(16).padStart(2, '0')}`
  }).join('')
}
