import { describe, expect, it } from 'vitest'
import {
  hasSufficientTitleEvidence,
  isLowInformationQuery,
  isLowInformationTitle,
  LOW_INFORMATION_TITLE_MIN_SCORE,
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
    expect(hasSufficientTitleEvidence(58, { title: '色戒' })).toBe(true)
  })
})
