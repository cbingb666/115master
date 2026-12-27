import type { LibraryFilm } from './model'

interface Profile {
  url: string
  source: 'JavDB' | 'JavBus'
  names: Set<string>
  sex?: 0 | 1
  ambiguous?: boolean
  partner?: Profile
}

function addToSet<T>(map: Map<string, Set<T>>, key: string, item: T) {
  let values = map.get(key)
  if (!values) {
    values = new Set()
    map.set(key, values)
  }
  values.add(item)
  return values
}

function actorSource(film: LibraryFilm, url: string) {
  if (film.mediaType !== 'jav' || !URL.canParse(url))
    return
  const { pathname, protocol } = new URL(url)
  if (protocol !== 'https:' && protocol !== 'http:')
    return
  const sources = film.record?.sources
  if (sources?.includes('JavDB') && /^\/actors\/[^/]+\/?$/.test(pathname))
    return 'JavDB'
  if (sources?.includes('JavBus') && /^\/star\/[^/]+\/?$/.test(pathname))
    return 'JavBus'
}

/** 只接受全库中双向唯一的跨站姓名对应。任一别名有歧义时，保留原链接。 */
function pairProfiles(byName: Map<string, Set<Profile>>) {
  for (const candidates of byName.values()) {
    if (candidates.size < 2)
      continue
    const [a, b] = candidates
    if (!a || !b || candidates.size > 2 || a.source === b.source
      || (a.sex !== undefined && b.sex !== undefined && a.sex !== b.sex)) {
      for (const candidate of candidates)
        candidate.ambiguous = true
      continue
    }
    if (a.partner && a.partner !== b)
      a.ambiguous = true
    if (b.partner && b.partner !== a)
      b.ambiguous = true
    a.partner = b
    b.partner = a
  }
}

/** 只修改本轮新建的展示对象，原始演员链接仍供详情、旧筛选和下次重建使用。 */
export function indexActorProfiles(films: LibraryFilm[]) {
  const namesByUrl = new Map<string, Set<string>>()
  const profiles = new Map<string, Profile>()
  const byName = new Map<string, Set<Profile>>()
  for (const film of films) {
    for (const [index, actor] of film.actors.entries()) {
      const url = actor.url?.trim()
      const name = actor.name.normalize('NFKC').trim().toLowerCase()
      if (!url || !name)
        continue
      const names = addToSet(namesByUrl, url, actor.name)
      const source = actorSource(film, url)
      if (!source)
        continue
      let profile = profiles.get(url)
      if (!profile) {
        profile = { url, source, names }
        profiles.set(url, profile)
      }
      const sex = film.record?.actors?.[index]?.sex
      if (sex !== undefined) {
        if (profile.sex !== undefined && profile.sex !== sex)
          profile.ambiguous = true
        profile.sex = sex
      }
      addToSet(byName, name, profile)
    }
  }
  pairProfiles(byName)
  // 同一作品分别列出的两位演员，即使跨站同名也不应折叠。
  for (const film of films) {
    if (film.mediaType !== 'jav' || film.actors.length < 2)
      continue
    const urls = new Set(film.actors.map(actor => actor.url?.trim()))
    for (const url of urls) {
      const profile = url && profiles.get(url)
      if (profile && profile.partner && urls.has(profile.partner.url))
        profile.ambiguous = true
    }
  }
  for (const film of films) {
    const aliases = new Set<string>()
    for (const actor of film.actors) {
      const url = actor.url?.trim()
      if (!url)
        continue
      const profile = film.mediaType === 'jav' ? profiles.get(url) : undefined
      const partner = profile?.partner
      if (profile && partner && !profile.ambiguous && !partner.ambiguous) {
        if (profile.source === 'JavBus')
          actor.profileUrl = partner.url
        for (const name of partner.names)
          aliases.add(name)
      }
      for (const name of namesByUrl.get(url) ?? [])
        aliases.add(name)
    }
    for (const actor of film.actors)
      aliases.delete(actor.name)
    if (aliases.size)
      film.actorAliases = [...aliases].sort()
  }
}

/** 收藏的旧地址可能使用配对前的 JavBus 链接。 */
export function resolveActorChoices(films: readonly LibraryFilm[], selected: string[]) {
  const replacements = new Map<string, string>()
  for (const film of films) {
    for (const actor of film.actors) {
      if (actor.profileUrl && actor.url)
        replacements.set(`url:${actor.url.trim()}`, `url:${actor.profileUrl}`)
    }
  }
  return [...new Set(selected.map(key => replacements.get(key) ?? key))]
}
