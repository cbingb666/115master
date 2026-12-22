import { features, normalize } from './index.ts'
import { intent } from './intent.ts'

interface FileInput {
  name: string
  size?: number
}

export type TreeKind = 'base' | 'shape' | 'joint' | 'intent'

export function treeFeatures(file: FileInput, kind: TreeKind) {
  const text = normalize(file.name)
  const x = features('structure', { name: text, size: file.size === undefined ? undefined : Math.floor(file.size / 4096) * 4096 })
  if (kind === 'base')
    return x
  const stem = text.replace(/\.[^.]+$/, '')
  const pieces = stem.split('.')
  x.push(
    Number(/\.(?:jpe?g|png|gif|bmp|webp)$/.test(text)),
    Number(/\.(?:srt|ssa|ass|vtt|nfo|sub)$/.test(text)),
    Number(/\.(?:txt|html?|md)$/.test(text)),
    Number(/\.(?:url|webloc|website|lnk)$/.test(text)),
    Number(/\.(?:flv|ts|webm|rmvb|wmv|m4v)$/.test(text)),
    pieces.length,
    pieces.at(-1)!.length,
    new Set(stem).size,
    ...[/[a-z]+/g, /\d+/g, /\p{Script=Han}+/gu, /[^\p{L}\p{N}]+/gu].flatMap((re) => {
      const runs = stem.match(re) ?? []
      return [runs.length, runs.reduce((m, s) => Math.max(m, s.length), 0), runs.join('').length]
    }),
  )
  if (kind === 'intent')
    return x.concat(intent(file.name))
  return kind === 'joint' ? x.concat(features('grams', file)) : x
}

type Node = number | [number, number, Node, Node]
export interface Forest {
  version: 1
  kind: TreeKind
  threshold: number
  mean: number[]
  scale: number[]
  trees: Node[]
}

export function createTree(model: Forest) {
  const { kind, threshold, mean, scale, trees } = model
  const length = { base: 8, shape: 28, intent: 44, joint: 1052 }[kind]
  function valid(n: Node, depth = 0): boolean {
    if (typeof n === 'number')
      return Number.isFinite(n)
    return depth < 16 && Array.isArray(n) && n.length === 4 && Number.isInteger(n[0])
      && n[0] >= 0 && n[0] < length && Number.isFinite(n[1])
      && valid(n[2], depth + 1) && valid(n[3], depth + 1)
  }
  if (model.version !== 1 || !length || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1
    || mean.length !== length || scale.length !== length || !mean.every(Number.isFinite)
    || !scale.every(v => Number.isFinite(v) && v > 0)
    || !trees.length || !trees.every(n => valid(n))) {
    throw new Error('树模型格式错误')
  }
  return (file: FileInput) => {
    const x = treeFeatures(file, kind)
    let margin = 0
    for (let node of trees) {
      while (typeof node !== 'number') {
        const i = node[0]
        node = (x[i] - mean[i]) / scale[i] <= node[1] ? node[2] : node[3]
      }
      margin += node
    }
    const score = 1 / (1 + Math.exp(-margin))
    return { score, candidate: score >= threshold }
  }
}
