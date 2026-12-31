import type { ActressImageMap } from './gfriends.ts'

export interface GfriendsAliasGroup {
  readonly names: readonly string[]
  readonly portraitPaths: readonly string[]
}

export type GfriendsAliasIndex = ReadonlyMap<string, GfriendsAliasGroup>

const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)$/i
const PLACEHOLDER = /^(?:avatar|default|placeholder|no[\s_-]*(?:image|photo|avatar|face|pic)|unknown|nowprinting|占位图|无头像|未設定)(?:[\d\s_.-]|$)/i

function normalizeName(name: string) {
  return name.normalize('NFKC').trim().toLowerCase()
}

/** Gfriends 用不同姓名键指向同一头像文件。只接受指向完全相同文件集合的姓名，避免用同名桥接两组。 */
export function indexGfriendsAliases(imageMap: ActressImageMap): GfriendsAliasIndex {
  const portraitsByName = new Map<string, { name: string, paths: Set<string> }>()
  for (const [key, entries] of imageMap) {
    const name = key.replace(IMAGE_EXTENSION, '')
    const normalized = normalizeName(name)
    if (!/\p{L}.*\p{L}/u.test(normalized) || PLACEHOLDER.test(normalized))
      continue
    const portraits = portraitsByName.get(normalized) ?? { name, paths: new Set<string>() }
    for (const { folder, filename } of entries) {
      const basename = filename.split('?', 1)[0]!
      if (folder && IMAGE_EXTENSION.test(basename) && !/[\\/]/.test(basename))
        portraits.paths.add(`${folder}/${basename}`)
    }
    portraitsByName.set(normalized, portraits)
  }

  const byPaths = new Map<string, { names: Map<string, string>, portraitPaths: string[] }>()
  for (const [key, { name, paths }] of portraitsByName) {
    if (!paths.size)
      continue
    const portraitPaths = [...paths].sort()
    const signature = JSON.stringify(portraitPaths)
    const group = byPaths.get(signature) ?? { names: new Map(), portraitPaths }
    group.names.set(key, name)
    byPaths.set(signature, group)
  }

  const aliases = new Map<string, GfriendsAliasGroup>()
  for (const { names, portraitPaths } of byPaths.values()) {
    if (names.size < 2)
      continue
    const hasNamedPortrait = portraitPaths.some((path) => {
      const basename = path.slice(path.lastIndexOf('/') + 1).replace(IMAGE_EXTENSION, '')
      const stem = normalizeName(basename.replace(/^AI-Fix-/i, '').replace(/-\d+$/, ''))
      return names.has(stem)
    })
    if (!hasNamedPortrait)
      continue
    const group = { names: [...names.values()].sort(), portraitPaths }
    for (const key of names.keys())
      aliases.set(key, group)
  }
  return aliases
}
