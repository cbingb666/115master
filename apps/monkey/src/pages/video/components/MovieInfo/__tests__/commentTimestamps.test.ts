import { describe, expect, it } from 'vitest'
import { findCommentTimestamps } from '../commentTimestamps'

describe('findCommentTimestamps', () => {
  it.each([
    ['7:5', 425],
    ['125:06', 7506],
    ['1:2:3', 3723],
    ['１∶　２﹕３．５', 3723.5],
    ['01:02,375', 62.375],
    ['１２ 分 ３４', 754],
    ['1小時 2分鐘 3.25秒鐘', 3723.25],
    ['1時3秒', 3603],
    ['5分', 300],
    ['1分半', 90],
    ['一个半小时', 5400],
    ['半分鐘', 30],
    ['1.5分钟', 90],
    ['1:02秒', 62],
    ['1:02:03.456', 3723.456],
    ['一分三十秒', 90],
    ['一分零五秒', 65],
    ['一百二十秒', 120],
    ['兩小時二十三分五秒', 8585],
    ['1h30', 5400],
    ['1h2m3', 3723],
    ['1分02秒', 62],
    ['75分鐘', 4500],
    ['75秒', 75],
    ['1h2m3s', 3723],
    ['１ｈ ２ｍ ３ｓ', 3723],
    ['1 hr 2 min 3.5 sec', 3723.5],
    ['2 minutes', 120],
    ['4.5s', 4.5],
    ['12′34″', 754],
    ['12\'34\'\'', 754],
    ['12’34.5', 754.5],
    ['12.05', 725],
    ['1.02.03', 3723],
    ['01．02．03', 3723],
  ])('识别 %s 并保留原文', (text, seconds) => {
    expect(findCommentTimestamps(text)).toEqual([{ index: 0, text, seconds }])
  })

  it('保留跨行、重复、区间和相邻时间的原文偏移', () => {
    const text = '😀从０：００到1:2.5，12分34秒。\n还有2m-3m，再看０：００'
    const expected = [
      { text: '０：００', seconds: 0 },
      { text: '1:2.5', seconds: 62.5 },
      { text: '12分34秒', seconds: 754 },
      { text: '2m', seconds: 120 },
      { text: '3m', seconds: 180 },
      { text: '０：００', seconds: 0 },
    ]
    let after = 0
    expect(findCommentTimestamps(text)).toEqual(expected.map((match) => {
      const index = text.indexOf(match.text, after)
      after = index + match.text.length
      return { ...match, index }
    }))
  })

  it('识别有时间语境的点号和独立成行的点号区间', () => {
    const text = '空降到 1.23，從12．05開始。\n2.40~3.50'
    const expected = [
      { text: '1.23', seconds: 83 },
      { text: '12．05', seconds: 725 },
      { text: '2.40', seconds: 160 },
      { text: '3.50', seconds: 230 },
    ]
    expect(findCommentTimestamps(text)).toEqual(expected.map(match => ({ ...match, index: text.indexOf(match.text) })))
  })

  it('有明确的跳转提示时识别和宽高比同形的时间', () => {
    expect(findCommentTimestamps('跳到16:9')).toEqual([{ index: 2, text: '16:9', seconds: 969 }])
  })

  it('正文中的时间段可分别跳转到两端', () => {
    expect(findCommentTimestamps('片段 12.34～13.05，1:2-3:4')).toEqual([
      { index: 3, text: '12.34', seconds: 754 },
      { index: 9, text: '13.05', seconds: 785 },
      { index: 15, text: '1:2', seconds: 62 },
      { index: 19, text: '3:4', seconds: 184 },
    ])
  })

  it('识别同一串空降时间中的所有点号写法', () => {
    expect(findCommentTimestamps('空降：12.34、13.05、15.00').map(match => match.seconds)).toEqual([754, 785, 900])
  })

  it.each([
    '一千三百秒',
    '第一时间看完，十分推荐',
    '一时之间',
    '2026-01-02 01:02:03',
    '上午 10:00',
    '剧情8分，演技9分，给了8分',
    '9分以上',
    '评分 9.50',
    '這部片我給8分',
    '8分/10',
    '满分10分',
    '得分 8:5',
    '好评 12.34 元',
    '12.34 倍速',
    '2026.12',
    '2026.12.13',
    '26.12.13',
    '版本 1.02.03',
    'v1.02.03',
    '宽高比 4:3',
    '畫面16∶9',
    '比例 2:1',
    '-1:23',
    '1:60',
    '1:60:02',
    '1:2:3:4',
    '1:2::3:4',
    '12 . 67',
    '12分 99',
    '12分34分',
    '1小时60分3秒',
    '1h 90m 3s',
    '1.5分',
    '12分之3',
    '15分贝',
    'abc12:34',
    '1h2msomething',
    '1:02pm',
    '13\n:45',
  ])('跳过非时间或不完整的候选 %s', (text) => {
    expect(findCommentTimestamps(text)).toEqual([])
  })
})
