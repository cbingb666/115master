import { annexBWasm } from './annex-b-wasm.js'

const WASM_MEMORY_BYTES = 65_536
const WASM_MIN_SCAN_BYTES = 256

type SimdScan = (bytes: Uint8Array, start: number) => boolean

let scanSimd: SimdScan | null | undefined

function loadSimd(): SimdScan | null {
  try {
    const binary = Uint8Array.from(atob(annexBWasm), byte => byte.charCodeAt(0))
    const { find, memory } = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports
    if (typeof find !== 'function' || !(memory instanceof WebAssembly.Memory))
      return null
    const scratch = new Uint8Array(memory.buffer)
    return (bytes, start) => {
      scratch.set(bytes)
      return find(start, bytes.length) >= 0
    }
  }
  catch {
    // The JavaScript scanner also works without SIMD or when CSP blocks Wasm.
    return null
  }
}

/** Search for an Annex B start code wholly contained in bytes[start..]. */
export function hasStartCode(bytes: Uint8Array, start: number): boolean {
  if (!Number.isInteger(start) || start < 0)
    return false
  if (bytes.length - start >= WASM_MIN_SCAN_BYTES && bytes.length <= WASM_MEMORY_BYTES) {
    if (scanSimd === undefined)
      scanSimd = loadSimd()
    if (scanSimd)
      return scanSimd(bytes, start)
  }

  /** The next two possible matches require a zero at the current marker. */
  let marker = start + 2
  while (marker < bytes.length) {
    const byte = bytes[marker]
    if (byte === 1 && bytes[marker - 1] === 0 && bytes[marker - 2] === 0)
      return true
    marker += byte === 0 ? 1 : 3
  }
  return false
}
