// @vitest-environment jsdom
import type { MediaVersionGroup } from '@115master/media-library'
import { createFileUid, createSourceId } from '@115master/file-index'
import { buildMediaRecordFromResult } from '@115master/media-library'
import { parseJavBusHtml, parseJavDBHtml } from '@115master/movie-source'
import { describe, expect, it } from 'vitest'
import { resolveActorChoices } from '../actorProfiles'
import { detailProfile } from '../detailModel'
import { buildLibraryFilms, filterLibraryFilms } from '../model'
import { profileValues } from '../profileFilters'

function credit(code: string, source: 'JavDB' | 'JavBus', id: string, name = '夏川'): MediaVersionGroup {
  const result = source === 'JavDB'
    ? parseJavDBHtml(`
        <span class="current-title">${code} 示例</span>
        <div class="panel-block"><strong>番號:</strong><span class="value">${code}</span></div>
        <div class="panel-block"><strong>演員:</strong><span class="value"><a href="/actors/${id}">${name}</a><i class="female"></i></span></div>
      `, { baseUrl: 'https://db.example', expectedCode: code })
    : parseJavBusHtml(`
        <div class="container"><h3>${code} 示例</h3>
          <div class="movie"><div class="info"><p><span class="header">識別碼:</span><span>${code}</span></p>
          <p class="header">演員</p></div><ul><li><a href="/star/${id}"><img title="${name}"></a></li></ul></div>
        </div>
      `, { baseUrl: 'https://bus.example', expectedCode: code })!
  const sourceId = createSourceId('115', 'mock')
  const fileUid = createFileUid(sourceId, code)
  const fileName = `${code}.mp4`
  const record = buildMediaRecordFromResult({
    fileUid,
    fileName,
    parsedIdentity: { category: 'jav_code', javCode: code, confidence: 'high', qualityTags: [] },
  }, result, 100)
  return {
    mediaKey: record.mediaKey,
    record,
    versions: [{ fileUid, sourceId, fileName, sizeBytes: 100, presence: 'present', qualityTags: [], matchedSource: source }],
    presentCount: 1,
    totalCount: 1,
  }
}

const db = credit('TST-001', 'JavDB', 'a')
const bus = credit('TST-002', 'JavBus', 'b')
const alias = credit('TST-003', 'JavBus', 'b', '晴夏')
const base = { category: 'jav', genre: 'all', tag: 'all', query: '' }
function library(groups: MediaVersionGroup[], previous?: ReturnType<typeof buildLibraryFilms>, portraitAliases?: Parameters<typeof buildLibraryFilms>[0]['portraitAliases']) {
  return buildLibraryFilms({ groups, previous, portraitAliases, entries: [], recent: [] })
}

describe('番号演员跨来源筛选', () => {
  it('从两站的旧记录生成同一个选项，从任一详情进入都可看到全部作品和别名', () => {
    const groups = structuredClone([db, bus, alias])
    const films = library(groups)
    expect(films).toHaveLength(3)
    expect(new Set(films.flatMap(film => profileValues(film, 'actor').map(item => item.value))).size).toBe(1)
    for (const film of films) {
      const [key] = detailProfile(film).actors[0]!
      expect(filterLibraryFilms(films, { ...base, refinements: { actor: [key] } }, 'title')).toHaveLength(3)
    }
    expect(filterLibraryFilms(films, { ...base, query: '晴夏' }, 'title')).toHaveLength(3)
    expect(groups).toEqual([db, bus, alias])
    const previous = ['url:https://bus.example/star/b', 'url:https://db.example/actors/a']
    expect(resolveActorChoices(films, previous)).toEqual(['url:https://db.example/actors/a'])
  })

  it('同站出现第二个人物链接时撤销跨站关联，保留原链接别名，移除冲突后可恢复', () => {
    const initial = library([bus, db, alias])
    const conflict = credit('TST-004', 'JavDB', 'c')
    const films = library([conflict, alias, db, bus], initial)
    expect(new Set(films.map(film => detailProfile(film).actors[0]![0])).size).toBe(3)
    expect(filterLibraryFilms(films, { ...base, query: '晴夏' }, 'title')).toHaveLength(2)
    const restored = library([db, alias, bus], films)
    expect(restored.map(film => detailProfile(film).actors)).toEqual(initial.map(film => detailProfile(film).actors))
    expect(filterLibraryFilms(restored, { ...base, query: '晴夏' }, 'title')).toHaveLength(3)
  })

  it('一个链接的不同别名指向另一站的不同人物时，不做传递合并', () => {
    const other = credit('TST-004', 'JavDB', 'c', '晴夏')
    const films = library([db, bus, alias, other])
    expect(new Set(films.map(film => detailProfile(film).actors[0]![0])).size).toBe(3)
  })

  it('性别冲突或同片分别署名时不合并，旧筛选仍指向原演员', () => {
    const conflict = structuredClone(bus)
    conflict.record!.actors[0]!.sex = 0
    const cast = structuredClone(bus)
    cast.record!.actors.push(db.record!.actors[0]!)
    cast.record!.sources.push('JavDB')
    for (const group of [conflict, cast]) {
      const films = library([db, group])
      const selected = ['url:https://bus.example/star/b']
      expect(resolveActorChoices(films, selected)).toEqual(selected)
      expect(filterLibraryFilms(films, { ...base, refinements: { actor: selected } }, 'title')).toHaveLength(1)
    }
  })

  it('仅有姓名的旧记录仍独立，不影响有明确链接的两站记录', () => {
    const legacy = structuredClone(alias)
    legacy.record!.actors = []
    legacy.record!.actorNames = ['夏川']
    const films = library([legacy, db, bus])
    const keys = films.map(film => detailProfile(film).actors[0]![0])
    expect(keys).toContain('name:夏川')
    expect(new Set(keys).size).toBe(2)
  })
})

describe('头像目录的演员别名搜索', () => {
  const portrait = { names: ['月森澪', '水城零'], portraitPaths: ['Studio/月森澪.jpg'] }
  const portraits = new Map(portrait.names.map(name => [name, portrait]))
  const current = credit('TST-011', 'JavDB', 'portrait-a', '月森澪')
  const legacy = credit('TST-012', 'JavDB', 'portrait-a', '水城零')
  legacy.record!.actors = []
  legacy.record!.actorNames = ['水城零']
  const search = (films: ReturnType<typeof buildLibraryFilms>, query: string) =>
    filterLibraryFilms(films, { ...base, query }, 'title').map(film => film.code)

  it('匹配新记录和旧姓名记录，两种署名可双向检索，演员筛选仍用原署名', () => {
    const groups = structuredClone([current, legacy])
    const previous = library(groups)
    expect(search(previous, '月森澪')).toEqual(['TST-011'])
    const films = library(groups, previous, portraits)
    expect(search(films, '月森澪')).toEqual(['TST-011', 'TST-012'])
    expect(search(films, '水城零')).toEqual(['TST-011', 'TST-012'])
    expect(search(films, '水城零 TST 011')).toEqual(['TST-011'])
    expect(resolveActorChoices(films, ['name:水城零'])).toEqual(['name:水城零'])
    expect(groups).toEqual([current, legacy])
  })

  it('新资料出现同站不同人物时停用这一组扩展，保留按原署名检索', () => {
    const previous = library([current, legacy], undefined, portraits)
    const conflict = credit('TST-013', 'JavDB', 'portrait-b', '月森澪')
    const films = library([current, legacy, conflict], previous, portraits)
    expect(search(films, '水城零')).toEqual(['TST-012'])
    expect(search(films, '月森澪')).toEqual(['TST-011', 'TST-013'])
    expect(search(library([current, legacy], films, portraits), '水城零')).toEqual(['TST-011', 'TST-012'])
  })

  it('同片分别列出的无链接演员也能否决头像别名扩展', () => {
    const cast = structuredClone(legacy)
    cast.record!.actorNames = ['月森澪', '水城零']
    const films = library([current, cast], undefined, portraits)
    expect(search(films, '水城零')).toEqual(['TST-012'])
  })
})
