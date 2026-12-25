import type { LibraryFilm } from './model'

export interface HeroPalette {
  a: string
  b: string
  c: string
  aPos: string
  bPos: string
}

const HERO_PALETTES: readonly HeroPalette[] = [
  { a: '255, 142, 68', b: '52, 102, 214', c: '30, 44, 84', aPos: '57% 36%', bPos: '82% 42%' },
  { a: '235, 199, 152', b: '52, 96, 214', c: '20, 32, 68', aPos: '40% 36%', bPos: '72% 46%' },
  { a: '92, 138, 208', b: '214, 232, 255', c: '16, 30, 54', aPos: '57% 38%', bPos: '80% 44%' },
]

export function heroPalette(film: Pick<LibraryFilm, 'mediaKey' | 'title'>): HeroPalette {
  let hash = 0
  for (const char of `${film.mediaKey}:${film.title}`)
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0
  return HERO_PALETTES[hash % HERO_PALETTES.length]!
}
