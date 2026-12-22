import { normalize } from '../src/index.ts'

function keys(name: string) {
  const stem = normalize(name).replace(/\.[^.]+$/, '').replace(/\.(?:zh|chs|cht|en|poster|cover)$/, '')
  return [stem, stem.replace(/\d+/g, '#'), stem.slice(0, 4)]
}

/** Use only a complete single directory snapshot. A page or search result supplies no context. */
export function directory(names: string[], complete: boolean) {
  const counts = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>()]
  if (complete) {
    for (const name of names) {
      keys(name).forEach((key, i) => counts[i].set(key, (counts[i].get(key) ?? 0) + 1))
    }
  }
  return (name: string) => {
    if (!complete || names.length < 2)
      return [0, 0, 0, 0, 0]
    const [paired, series, prefix] = keys(name).map((key, i) => Math.max(0, (counts[i].get(key) ?? 0) - 1))
    return [1, Number(paired > 0), Math.log1p(series), prefix / (names.length - 1), Number(!series && !prefix && names.length >= 5)]
  }
}
