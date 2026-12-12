type AmfValue = number | boolean | string | null | undefined | AmfObject | AmfValue[]
interface AmfObject {
  [name: string]: AmfValue
}

class AmfReader {
  private offset = 0
  private readonly view: DataView

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }

  value(depth = 0): AmfValue {
    if (depth > 32)
      throw new RangeError('Too many nested AMF values')
    const typeOffset = this.offset
    const type = this.uint8()
    switch (type) {
      case 0: {
        const value = this.view.getFloat64(this.offset)
        this.offset += 8
        return value
      }
      case 1:
        return this.uint8() !== 0
      case 2:
      case 4:
        return this.string(this.uint16())
      case 3:
        return this.object(depth)
      case 5:
        return null
      case 6:
      case 9:
        return undefined
      case 7:
        return this.uint16()
      case 8:
        return this.object(depth, this.uint32())
      case 10: {
        const count = this.uint32()
        const values: AmfValue[] = []
        for (let index = 0; index < count; index++)
          values.push(this.value(depth + 1))
        return values
      }
      case 11: {
        /** Match the numeric date value published by the previous demuxer. */
        const value = this.view.getFloat64(typeOffset)
        this.offset += 10
        return value
      }
      case 12:
        return this.string(this.uint32())
      default:
        throw new RangeError(`Unsupported FLV AMF type ${type}`)
    }
  }

  private uint8() {
    return this.view.getUint8(this.offset++)
  }

  private uint16() {
    const value = this.view.getUint16(this.offset)
    this.offset += 2
    return value
  }

  private uint32() {
    const value = this.view.getUint32(this.offset)
    this.offset += 4
    return value
  }

  private string(length: number) {
    const end = this.offset + length
    if (end > this.data.length)
      throw new RangeError('Truncated FLV AMF string')
    let value = ''
    while (this.offset < end)
      value += String.fromCharCode(this.data[this.offset++])
    return value
  }

  private object(depth: number, count = Infinity): AmfObject {
    const entries: [string, AmfValue][] = []
    while (entries.length < count) {
      const length = this.uint16()
      if (length === 0 && this.data[this.offset] === 9) {
        this.offset++
        return Object.fromEntries(entries)
      }
      const name = this.string(length)
      entries.push([name, this.value(depth + 1)])
    }
    this.offset += 3
    return Object.fromEntries(entries)
  }
}

export function readScriptTag(data: Uint8Array): AmfObject {
  const reader = new AmfReader(data)
  const name = String(reader.value())
  return { [name]: reader.value() }
}
