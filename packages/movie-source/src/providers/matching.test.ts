import { describe, expect, it } from 'vitest'
import {
  extractSeasonNumber,
  hasSequelMismatch,
  hasSufficientCandidateEvidence,
  hasSufficientTitleEvidence,
  isExactYearMatch,
  isLowInformationQuery,
  isLowInformationTitle,
  isSeasonCompatible,
  isYearCompatibleForQuery,
  LOW_INFORMATION_TITLE_MIN_SCORE,
  MISSING_YEAR_CANDIDATE_TITLE_MIN_SCORE,
  resolveQuerySeason,
  scoreCjkLocalizedTitleMatch,
  scoreTitleMatch,
} from './matching.ts'

describe('低信息量片名判定', () => {
  it('将通用剪辑/片段/花絮/合集类片名识别为低信息量', () => {
    for (const title of [
      '',
      '   ',
      '剪辑',
      '精彩片段',
      '片段合集',
      '预告片',
      '花絮特辑',
      '混剪视频',
      'The Clip',
      'clip compilation',
      'Movie Trailer',
      '门',
    ]) {
      expect(isLowInformationTitle(title), JSON.stringify(title)).toBe(true)
    }
  })

  it('不将已有明确片名的短名或完整片名识别为低信息量', () => {
    for (const title of [
      '色戒',
      '黑镜',
      '法利赛人',
      '黑土无言',
      '外出2005',
      'Sometimes I Want to Be a Porn Star',
      'Secret Sharer',
      '10-Day Lover',
      'A Muse',
      'Up',
    ]) {
      expect(isLowInformationTitle(title), JSON.stringify(title)).toBe(false)
    }
  })

  it('仅在全部查询标题都缺信息且无显式外部 ID 时判定查询为低信息量', () => {
    expect(isLowInformationQuery({ title: '剪辑' })).toBe(true)
    expect(isLowInformationQuery({ title: '精彩片段', altTitle: 'Highlights' })).toBe(true)
    expect(isLowInformationQuery({ title: 'Sometimes I Want to Be a Porn Star' })).toBe(false)
    expect(isLowInformationQuery({ title: '剪辑', altTitle: 'Blow Out' })).toBe(false)
    expect(isLowInformationQuery({ title: '剪辑', explicitIds: { imdb: 'tt0082085' } })).toBe(false)
  })

  it('低信息量查询必须获得精确标题分，普通查询仍接受零分以上的候选分', () => {
    expect(hasSufficientTitleEvidence(58, { title: '剪辑' })).toBe(false)
    expect(hasSufficientTitleEvidence(LOW_INFORMATION_TITLE_MIN_SCORE - 1, { title: '剪辑' })).toBe(false)
    expect(hasSufficientTitleEvidence(LOW_INFORMATION_TITLE_MIN_SCORE, { title: '剪辑' })).toBe(true)
    expect(hasSufficientTitleEvidence(0, { title: '色戒' })).toBe(false)
    expect(hasSufficientTitleEvidence(58, { title: '色戒', year: 2007 })).toBe(true)
    expect(hasSufficientTitleEvidence(58, { title: '色戒' })).toBe(false)
    expect(hasSufficientTitleEvidence(80, { title: '色戒' })).toBe(true)
  })

  it('正常作品名包含通用词时不被误判为低信息量', () => {
    for (const title of ['记忆片段', '电影少女', '剧集人生', '合集之家', '短片故事'])
      expect(isLowInformationTitle(title), title).toBe(false)
    for (const title of ['电影', '剧集', '片段', '合集', '电影片段'])
      expect(isLowInformationTitle(title), title).toBe(true)
  })
})

describe('季号与年份一致性', () => {
  it('提取中英文季号并解析查询季号', () => {
    expect(extractSeasonNumber('示例剧 第二季')).toBe(2)
    expect(extractSeasonNumber('示例剧 第十二季')).toBe(12)
    expect(extractSeasonNumber('Example Show Season 3')).toBe(3)
    expect(extractSeasonNumber('Example Show S02')).toBe(2)
    expect(extractSeasonNumber('Example Show 2nd Season')).toBe(2)
    expect(extractSeasonNumber('Example Show Second Season')).toBe(2)
    expect(resolveQuerySeason({ season: 4, title: '示例剧', altTitle: undefined })).toBe(4)
    expect(resolveQuerySeason({ title: '示例剧 第三季' })).toBe(3)
  })

  it('拒绝不同明确季号，未指定季号时不接受后季记录', () => {
    const query = { category: 'tv_episode' as const, title: '示例剧', season: 2 }
    expect(isSeasonCompatible(['示例剧 第一季'], query)).toBe(false)
    expect(isSeasonCompatible(['示例剧 第二季'], query)).toBe(true)
    expect(isSeasonCompatible(['示例剧'], query)).toBe(true)
    expect(isSeasonCompatible(['示例剧 第二季'], { category: 'tv_episode', title: '示例剧', season: 1 })).toBe(false)
    expect(isSeasonCompatible(['示例剧 第一季'], { category: 'tv_episode', title: '示例剧', season: 1 })).toBe(true)
    expect(isSeasonCompatible(['示例剧 第二季'], { category: 'tv_episode', title: '示例剧' })).toBe(false)
    expect(isSeasonCompatible(['示例剧 第一季'], { category: 'tv_episode', title: '示例剧' })).toBe(true)
    expect(isSeasonCompatible(['示例剧 第三季'], { category: 'tv_episode', title: '示例剧 第二季' })).toBe(false)
    expect(isSeasonCompatible(['示例剧 第二季'], { category: 'tv_episode', title: '示例剧 第二季' })).toBe(true)
  })

  it('严格年份：影视与剧集均要求精确年份，仅同季标记记录例外', () => {
    expect(isYearCompatibleForQuery(2023, { category: 'movie', title: '示例片', year: 2024 })).toBe(false)
    expect(isYearCompatibleForQuery(2024, { category: 'movie', title: '示例片', year: 2024 })).toBe(true)
    expect(isYearCompatibleForQuery(2021, { category: 'tv_episode', title: '示例剧', season: 1, year: 2018 }, ['示例剧'])).toBe(false)
    expect(isYearCompatibleForQuery(2018, { category: 'tv_episode', title: '示例剧', season: 1, year: 2018 }, ['示例剧'])).toBe(true)
    expect(isYearCompatibleForQuery(2021, { category: 'tv_episode', title: '示例剧', year: 2018 }, ['示例剧'])).toBe(false)
    expect(isYearCompatibleForQuery(2008, { category: 'tv_episode', title: '示例剧', year: 2006 }, ['Example Show'])).toBe(false)
    expect(isYearCompatibleForQuery(2022, { category: 'tv_episode', title: '示例剧', season: 6, year: 2015 }, ['示例剧 第六季'])).toBe(true)
    expect(isYearCompatibleForQuery(2022, { category: 'tv_episode', title: '示例剧', season: 6, year: 2015 }, ['示例剧 第五季'])).toBe(false)
    expect(isYearCompatibleForQuery(2022, { category: 'tv_episode', title: '示例剧', season: 6, year: 2015 }, ['示例剧'])).toBe(false)
    expect(isYearCompatibleForQuery(1988, { category: 'tv_episode', title: '示例剧', season: 6, year: 2015 }, ['示例剧 第六季'])).toBe(true)
    expect(isExactYearMatch('2024-03-01', 2024)).toBe(true)
    expect(isExactYearMatch(2023, 2024)).toBe(false)
  })

  it('候选缺年份时要求强标题证据，显式年份候选不受影响', () => {
    const query = { title: '示例剧', year: 2018 }
    expect(hasSufficientCandidateEvidence(MISSING_YEAR_CANDIDATE_TITLE_MIN_SCORE - 1, query, undefined)).toBe(false)
    expect(hasSufficientCandidateEvidence(MISSING_YEAR_CANDIDATE_TITLE_MIN_SCORE, query, undefined)).toBe(true)
    expect(hasSufficientCandidateEvidence(65, query, 2018)).toBe(true)
    expect(hasSufficientCandidateEvidence(65, query, '2018-01-01')).toBe(true)
    expect(hasSufficientCandidateEvidence(65, { title: '剪辑', year: 2018 }, 2018)).toBe(false)
    expect(hasSufficientCandidateEvidence(58, { title: '示例片' }, 2018)).toBe(false)
  })

  it('查询明确续集序号时拒绝缺少续集序号的候选，并检测跨语言续集错配', () => {
    expect(scoreTitleMatch(['Sand Dunes'], ['Sand Dunes 2'])).toBe(0)
    expect(scoreTitleMatch(['Dune: Part Two'], ['Dune Part Two'])).toBe(100)
    expect(hasSequelMismatch(['Example Show'], ['示例剧2'])).toBe(true)
    expect(hasSequelMismatch(['Example Show Part Two'], ['示例剧'])).toBe(true)
    expect(hasSequelMismatch(['Example Show Part Two'], ['示例剧2'])).toBe(false)
    expect(hasSequelMismatch(['Example Show'], ['示例剧'])).toBe(false)
  })

  it('长前缀相同但后缀异译的中文标题不产生严格标题证据', () => {
    expect(scoreTitleMatch(['示例导演的奇想'], ['示例导演之秘柜'])).toBe(0)
    expect(scoreTitleMatch(['示例导演的匹诺曹'], ['示例导演之秘柜'])).toBe(0)
  })

  it('受控 CJK 异译名兜底只接受长度、前缀与字符集合相似度同时达标的候选', () => {
    expect(scoreCjkLocalizedTitleMatch(['吉尔莫·德尔·托罗的奇思妙想'], ['吉尔莫·德尔·托罗之珍奇柜'])).toBe(80)
    expect(scoreCjkLocalizedTitleMatch(['吉尔莫·德尔·托罗的匹诺曹'], ['吉尔莫·德尔·托罗之珍奇柜'])).toBe(0)
    expect(scoreCjkLocalizedTitleMatch(['吉尔莫·德尔·托罗的午夜怪谈'], ['吉尔莫·德尔·托罗之珍奇柜'])).toBe(0)
    expect(scoreCjkLocalizedTitleMatch(['示例导演的奇想'], ['示例导演之秘柜'])).toBe(0)
    expect(scoreCjkLocalizedTitleMatch(['Example Show 示例奇想'], ['Example Show 示例秘柜'])).toBe(0)
    expect(scoreCjkLocalizedTitleMatch(['吉尔莫·德尔·托罗的奇思妙想2'], ['吉尔莫·德尔·托罗之珍奇柜'])).toBe(0)
  })
})
