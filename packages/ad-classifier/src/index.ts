export { loadRetvec } from './retvec.ts'

export interface FileInput {
  name: string
  size?: number
}

export const version = 'file-v1/retvec-v1-utf16-mean/grams2-4-1024'
export type Kind = 'grams' | 'structure' | 'embedding' | 'combined'

export interface LinearModel {
  version: string
  kind: Kind
  mean: number[]
  scale: number[]
  weights: number[]
  bias: number
  threshold: number
}

export function normalize(name: string) {
  return name.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '').trim()
}

function structure({ name, size }: FileInput) {
  const text = normalize(name)
  const known = size !== undefined && Number.isSafeInteger(size) && size >= 0
  return [
    Number(known),
    known ? Math.log1p(size) : 0,
    Math.log1p(text.length),
    (text.match(/\d/g)?.length ?? 0) / text.length,
    (text.match(/[^\p{L}\p{N}]/gu)?.length ?? 0) / text.length,
    Number(/\.(?:txt|html?|url|lnk|pdf)$/.test(text)),
    Number(/\.(?:mp4|mkv|avi|mov)$/.test(text)),
    Number(/\.(?:srt|ass|vtt|nfo|jpg|png)$/.test(text)),
  ]
}

function grams(name: string) {
  const chars = Array.from(`^${normalize(name)}$`)
  const bins = Array.from({ length: 1024 }, () => 0)
  for (let i = 0; i < chars.length; i++) {
    let hash = 2166136261
    for (let j = i; j < Math.min(chars.length, i + 4); j++) {
      hash = Math.imul(hash ^ chars[j].codePointAt(0)!, 16777619)
      if (j > i)
        bins[(hash ^ (hash >>> 16)) & 1023]++
    }
  }
  const norm = Math.hypot(...bins)
  return bins.map(n => n / norm)
}

export function features(kind: Kind, file: FileInput, embedding?: number[]) {
  if (!normalize(file.name))
    throw new Error('缺少文件名')
  if (kind === 'grams')
    return grams(file.name)
  if (kind === 'structure')
    return structure(file)
  if (embedding?.length !== 256 || !embedding.every(Number.isFinite))
    throw new Error('需要 RETVec v1 向量')
  return kind === 'combined' ? embedding.concat(structure(file)) : embedding
}

export function createClassifier(model: LinearModel, embed?: (names: string[]) => number[][]) {
  const { version: schema, kind, mean, scale, weights, bias, threshold } = model
  const length = { grams: 1024, structure: 8, embedding: 256, combined: 264 }[kind]
  if (schema !== version || !length || !Number.isFinite(bias)
    || !Number.isFinite(threshold) || threshold < 0 || threshold > 1
    || ![mean, scale, weights].every(a => Array.isArray(a) && a.length === length && a.every(Number.isFinite))
    || scale.some(s => s <= 0)) {
    throw new Error('模型版本或参数不兼容')
  }

  return (files: FileInput[]) => {
    const vectors = kind === 'embedding' || kind === 'combined' ? embed?.(files.map(f => f.name)) : undefined
    return files.map((file, i) => {
      const x = features(kind, file, vectors?.[i])
      const z = x.reduce((sum, value, j) => sum + weights[j] * ((value - mean[j]) / scale[j]), bias)
      if (!Number.isFinite(z))
        throw new TypeError('分数异常')
      const score = 1 / (1 + Math.exp(-z))
      return { score, candidate: score >= threshold }
    })
  }
}
