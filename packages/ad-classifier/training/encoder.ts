import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadRetvec, version } from '../src/index.ts'

export function bytes(file: string) {
  return Uint8Array.from(readFileSync(file)).buffer
}

export async function encoder() {
  const tf = await import('@tensorflow/tfjs')
  tf.enableProdMode()
  await tf.setBackend('cpu')
  return loadRetvec(tf, bytes('.local/model.json'), bytes('.local/group1-shard1of1.bin'))
}

export async function embeddings(names: string[]) {
  const root = '.local/cache'
  mkdirSync(root, { recursive: true })
  const path = (s: string) => `${root}/${createHash('sha256').update(JSON.stringify([version, s])).digest('hex')}.json`
  const vectors = new Map<string, number[]>()
  const missing: string[] = []
  for (const name of new Set(names)) {
    if (existsSync(path(name))) {
      const v = JSON.parse(readFileSync(path(name), 'utf8'))
      if (!Array.isArray(v) || v.length !== 256 || !v.every(Number.isFinite))
        throw new Error('缓存损坏')
      vectors.set(name, v)
    }
    else {
      missing.push(name)
    }
  }
  if (missing.length) {
    const model = await encoder()
    try {
      model.embed(missing).forEach((v, i) => {
        writeFileSync(path(missing[i]), JSON.stringify(v))
        vectors.set(missing[i], v)
      })
    }
    finally {
      model.dispose()
    }
  }
  return { vectors, misses: missing.length }
}
