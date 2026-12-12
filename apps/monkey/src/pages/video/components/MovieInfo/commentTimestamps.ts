interface CommentTimestamp {
  index: number
  text: string
  seconds: number
}

interface TimeParts {
  hours?: string
  half?: string
  minutes?: string
  seconds?: string
  remainder?: string
}

const CLOCK = /(?<!\d)\d+(?:\s*:\s*\d+)+(?:\.\d+|,\d{3}(?![\d:]))?(?:秒|s\b)?/gi
const DOT_CLOCK = /(?<!\d)\d+(?:\s*\.\s*\d+)+/g
const QUOTED = /(?<!\d)(?<minutes>\d+)\s*'\s*(?<seconds>\d+(?:\.\d+)?)(?:\s*(?:"|''))?/g
const CHINESE_NUMBER = '零〇一二两兩三四五六七八九十百千萬万'
const NUMBER = String.raw`\d+(?:\.\d+)?|[${CHINESE_NUMBER}]{1,6}|半`
const UNITS = new RegExp(
  String.raw`(?<![\d${CHINESE_NUMBER}])(?=(?:${NUMBER})\s*[个個小时時分秒hms])`
  + String.raw`(?:(?<hours>${NUMBER})\s*(?:[个個](?<half>半)?小[时時]|小?[时時]|hours?|hrs?|h))?`
  + String.raw`(?:\s*(?<minutes>${NUMBER})\s*(?:分[钟鐘鍾]?|minutes?|mins?|m))?`
  + String.raw`(?:\s*(?:(?<seconds>${NUMBER})\s*(?:秒[钟鐘鍾]?|seconds?|secs?|s)|(?<remainder>半|\d{1,2}(?![\d.:]|\s*(?:[分时時mh]|小[时時])))))?`,
  'gi',
)

const CLOCK_IN_LIST = String.raw`\d+(?:(?:\s*:\s*\d+){1,2}|(?:\s*\.\s*\d{2}){1,2})`
const SEPARATOR = String.raw`\s*[-~—–至到、,;/]\s*`
const CLOCK_BEFORE = new RegExp(String.raw`${CLOCK_IN_LIST}${SEPARATOR}$`)
const CLOCK_AFTER = new RegExp(String.raw`^${SEPARATOR}${CLOCK_IN_LIST}`)
const TIME_BEFORE = /(?:[从從]|高能|空降[到点點]?|跳(?:到|[转轉]到?)|[时時][间間][点點段轴軸戳]?|[进進]度|定位到?|\b(?:seek(?: to)?|timestamp|at))(?:\s*[:=])?\s*$/i
const TIME_AFTER = /^\s*(?:[处處]|起播|[开開]始)/
const NON_TIME_BEFORE = /(?:[评評打得满滿比]分|分[数數]|比例|[画畫]幅|版本|日期|上午|下午|晚上|凌晨|\d{4}[-./]\d{1,2}[-./]\d{1,2}|\b(?:rating|score|ratio|aspect(?: ratio)?|version|date))(?:\s*[:=])?\s*$/i
const NON_TIME_AFTER = /^\s*(?:[满滿评評]分|好[评評]|比例|[画畫]幅|(?:rating|score|ratio)\b)/i
const SCORE_BEFORE = /(?:[给給打加扣评評][了个個]?|[剧劇]情|演技|[画畫][质質]|[颜顏]值|[综綜]合)(?:\s*[:=])?\s*$/
const ASPECT_RATIOS = new Set(['1:1', '3:2', '2:3', '4:3', '3:4', '4:5', '5:4', '16:9', '9:16', '16:10', '10:16', '21:9', '32:9'])
const WORD_CHARACTER = /[\p{Script=Latin}\p{N}_]/u
const NUMBER_BEFORE = /\d(?:\s*:[.:\s]*|\.[.:]*|\s*(?:[分秒][钟鐘鍾]?|小?[时時]))$/
const NUMBER_AFTER = /^(?:\s*:[.:\s]*|\.[.:]*)\d/
const CONTEXT_LENGTH = 48

function normalize(text: string) {
  return text
    .replace(/[\uFF01-\uFF5E]/g, character => character.normalize('NFKC'))
    .replace(/[﹕︰∶꞉]/g, ':')
    .replace(/[﹒·]/g, '.')
    .replace(/[′’‘‵]/g, '\'')
    .replace(/[″”“‶]/g, '"')
}

function clockParts(value: string, dot: boolean): TimeParts | undefined {
  const fields = value.replace(/[秒s]$/i, '').split(dot ? '.' : ':').map(field => field.trim())
  if (fields.length !== 2 && fields.length !== 3)
    return
  const seconds = fields[fields.length - 1]!.replace(',', '.')
  const minutes = fields[fields.length - 2]!
  const hours = fields.length === 3 ? fields[0] : undefined
  if (dot ? seconds.length !== 2 : seconds.split('.')[0]!.length > 2)
    return
  if (hours !== undefined && (minutes.length > 2 || (dot && (minutes.length !== 2 || hours.length > 2))))
    return
  return { hours, minutes, seconds }
}

function readNumber(value = '0'): number {
  if (value === '半')
    return 0.5
  if (/^\d/.test(value))
    return Number(value)
  const digits = value
    .replace(/[两兩]/g, '二')
    .replace(/〇/g, '零')
    .replace(/[零一二三四五六七八九]/g, digit => String('零一二三四五六七八九'.indexOf(digit)))
  if (/^\d+$/.test(digits))
    return Number(digits)
  const parts = /^(?:(\d)百0?)?(?:(\d?)十)?(\d)?$/.exec(digits)
  if (!parts)
    return Number.NaN
  const [, hundreds = '0', tens = '0', ones = '0'] = parts
  return Number(hundreds) * 100 + Number(tens || '1') * 10 + Number(ones)
}

function toSeconds({ hours, half, minutes, seconds, remainder }: TimeParts) {
  if (remainder) {
    const part = remainder === '半' ? '30' : remainder
    if (minutes !== undefined)
      seconds = part
    else if (hours !== undefined)
      minutes = part
    else
      return
  }
  const minute = readNumber(minutes)
  const second = readNumber(seconds)
  if ((hours !== undefined && minute >= 60) || ((hours !== undefined || minutes !== undefined) && second >= 60))
    return
  const total = readNumber(hours) * 3600 + (half ? 1800 : 0) + minute * 60 + second
  if (Number.isSafeInteger(Math.trunc(total)))
    return total
}

function isTimeContext(value: string, before: string, after: string) {
  if (WORD_CHARACTER.test(before.slice(-1)) || WORD_CHARACTER.test(after[0] ?? ''))
    return false
  if (NUMBER_BEFORE.test(before) || NUMBER_AFTER.test(after) || /^(?:[分秒]|小[时時])/.test(after))
    return false
  if (/[+-]$/.test(before) && !/[\d'"hms时時分秒钟鐘鍾]\s*[+-]$/i.test(before))
    return false
  if (/[时時]$/.test(value) && /^[间間]/.test(after))
    return false
  if (NON_TIME_BEFORE.test(before) || NON_TIME_AFTER.test(after))
    return false
  if (value.endsWith('分') && (value.includes('.') || SCORE_BEFORE.test(before) || /^\s*(?:[贝貝之数數]|辨率|以上|以下|\/\s*\d+\b(?!\s*:))/.test(after)))
    return false
  return true
}

function isAmbiguous(pattern: RegExp, value: string, parts: TimeParts, standalone: boolean) {
  if (pattern === CLOCK)
    return ASPECT_RATIOS.has(value.replace(/\s/g, ''))
  if (pattern === DOT_CLOCK) {
    if (parts.hours === undefined)
      return !standalone || parts.minutes!.length > 3
    return Number(parts.hours) >= 10 && Number(parts.minutes) <= 12 && Number(parts.seconds) <= 31
  }
  return !/\d/.test(value) && /[分时時]$/.test(value) && !/[小分时時]/.test(value.slice(0, -1))
}

export function findCommentTimestamps(text: string): CommentTimestamp[] {
  const matches: CommentTimestamp[] = []
  let offset = 0
  for (const line of text.split('\n')) {
    const normalized = normalize(line)
    const trimmed = normalized.trim()
    for (const pattern of [CLOCK, DOT_CLOCK, QUOTED, UNITS]) {
      for (const { 0: value, groups, index } of normalized.matchAll(pattern)) {
        const before = normalized.slice(Math.max(0, index - CONTEXT_LENGTH), index)
        const after = normalized.slice(index + value.length, index + value.length + CONTEXT_LENGTH)
        if (!value || !isTimeContext(value, before, after))
          continue
        const parts = groups ?? clockParts(value, pattern === DOT_CLOCK)
        if (!parts)
          continue
        const explicit = TIME_BEFORE.test(before) || TIME_AFTER.test(after) || CLOCK_BEFORE.test(before) || CLOCK_AFTER.test(after)
        if (!explicit && isAmbiguous(pattern, value, parts, value === trimmed))
          continue
        const seconds = toSeconds(parts)
        if (seconds !== undefined)
          matches.push({ index: offset + index, text: line.slice(index, index + value.length), seconds })
      }
    }
    offset += line.length + 1
  }

  let end = 0
  return matches.sort((a, b) => a.index - b.index || b.text.length - a.text.length).filter((match) => {
    if (match.index < end)
      return false
    end = match.index + match.text.length
    return true
  })
}
