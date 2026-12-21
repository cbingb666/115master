export interface MovieCodeSeries {
  readonly prefix: string
  readonly compactSerialNormalization: 'preserve' | 'trim-five-digit-padding'
  readonly source:
    | { readonly kind: 'official-catalog', readonly reference: string }
    | { readonly kind: 'existing-rule' }
    | { readonly kind: 'confirmed-example' }
}

type DigitRange = readonly [minimum: number, maximum: number]
type Separator = 'optional' | 'required'

export type SeriesSerialFormat
  = | { readonly kind: 'serial', readonly digits: DigitRange, readonly tags: readonly string[] }
    | { readonly kind: 'paired-serial', readonly firstDigits: DigitRange, readonly secondDigits: DigitRange, readonly separator: Separator, readonly outputPrefix: 'include' | 'omit' }
    | { readonly kind: 'letter-serial', readonly digits: DigitRange }

export interface SeriesFamily {
  readonly names: readonly { readonly prefix: string, readonly aliases: readonly string[] }[]
  readonly leftBoundary: 'non-letter' | 'non-alphanumeric'
  readonly compoundSeparator: Separator
  readonly serial: SeriesSerialFormat
  readonly reservedFallbackPrefixes: readonly string[]
}

/** 数组顺序就是匹配优先级；日期规则位于这两组之间。 */
export const beforeDateSeries: readonly SeriesFamily[] = [
  {
    names: [{ prefix: 'FC2-PPV', aliases: ['FC2', 'FC2PPV', 'FC'] }],
    leftBoundary: 'non-alphanumeric',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [6, 7], tags: [] },
    reservedFallbackPrefixes: ['PPV'],
  },
  {
    names: [{ prefix: 'HEYZO', aliases: [] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [4, 4], tags: ['hd', 'lt'] },
    reservedFallbackPrefixes: ['HEYZO'],
  },
  {
    names: [
      { prefix: 'MDX', aliases: [] },
      { prefix: 'MDX-NS', aliases: [] },
      { prefix: 'MKY', aliases: [] },
      { prefix: 'MKY-NS', aliases: [] },
      { prefix: 'MD', aliases: [] },
      { prefix: 'MD-NS', aliases: [] },
    ],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [3, 4], tags: [] },
    reservedFallbackPrefixes: [],
  },
  {
    names: [{ prefix: 'MTVQ', aliases: [] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [2, 3], tags: [] },
    reservedFallbackPrefixes: [],
  },
]

export const afterDateSeries: readonly SeriesFamily[] = [
  {
    names: [{ prefix: 'HEYDOUGA', aliases: [] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'paired-serial', firstDigits: [4, 4], secondDigits: [3, 4], separator: 'required', outputPrefix: 'omit' },
    reservedFallbackPrefixes: [],
  },
  {
    names: [{ prefix: 'CARIB', aliases: ['CARIBBEAN'] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'paired-serial', firstDigits: [3, 3], secondDigits: [3, 3], separator: 'optional', outputPrefix: 'include' },
    reservedFallbackPrefixes: ['CARIB'],
  },
  {
    names: [{ prefix: 'TOKYO-HOT', aliases: ['TOKYOHOT'] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'letter-serial', digits: [4, 4] },
    reservedFallbackPrefixes: ['TOKYO', 'HOT'],
  },
  {
    names: [{ prefix: 'XXX-AV', aliases: [] }],
    leftBoundary: 'non-letter',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [2, 5], tags: [] },
    reservedFallbackPrefixes: [],
  },
  {
    names: [
      { prefix: 'MKBD', aliases: [] },
      { prefix: 'CWPBD', aliases: [] },
      { prefix: 'LAFBD', aliases: [] },
    ],
    leftBoundary: 'non-alphanumeric',
    compoundSeparator: 'optional',
    serial: { kind: 'letter-serial', digits: [2, 3] },
    reservedFallbackPrefixes: [],
  },
  {
    names: [{ prefix: 'SM3D2DBD', aliases: [] }],
    leftBoundary: 'non-alphanumeric',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [2, 3], tags: [] },
    reservedFallbackPrefixes: [],
  },
  {
    names: [
      { prefix: 'GACHIG', aliases: [] },
      { prefix: 'HAMEDAI', aliases: [] },
      { prefix: 'JUKUJO', aliases: [] },
    ],
    leftBoundary: 'non-alphanumeric',
    compoundSeparator: 'optional',
    serial: { kind: 'serial', digits: [3, 4], tags: [] },
    reservedFallbackPrefixes: [],
  },
]

/** 按核实目录的位置分组，只证明系列存在，不推导补零策略。 */
export const officialCatalogs = [
  { site: 'https://s1s1s1.com', homepage: ['SNOS', 'OFJE'], search: ['SSIS', 'SSNI', 'SNIS', 'SOE', 'ONED', 'ONSD', 'SIVR'] },
  { site: 'https://ideapocket.com', homepage: ['IDPC', 'IPZZ', 'IPOK'], search: ['IPX', 'IPTD', 'SUPD', 'IPSD', 'IPVR'] },
  { site: 'https://moodyz.com', homepage: ['MIDA', 'MNGS', 'MIKR', 'MIMK', 'MDHR', 'MIZD', 'MIAB'], search: ['MIDE', 'MIDV', 'MIAA', 'MIFD', 'MIRD', 'MIBD'] },
  { site: 'https://madonna-av.com', homepage: ['JQJ', 'JUR', 'ROE', 'ACHJ', 'JUMS', 'SPJQJ', 'URE', 'ROEB'], search: ['JUL', 'JUY', 'JUX', 'JUQ', 'JUC', 'JUSD', 'JUVR'] },
]

export const officialWorks = [
  { prefix: 'ADN', reference: 'https://attackers.net/works/detail/ADN818' },
  { prefix: 'ATID', reference: 'https://attackers.net/works/detail/ATID712' },
  { prefix: 'PPPE', reference: 'https://oppai-av.com/works/detail/PPPE459' },
  { prefix: 'CAWB', reference: 'https://kawaiikawaii.jp/works/detail/CAWB056' },
]

export const confirmedSeries = [
  {
    prefixes: ['ABP', 'ATFB', 'IPTD', 'IPX', 'IPZ', 'IPZZ', 'JUL', 'MEYD', 'MXGS', 'SDMU'],
    compactSerialNormalization: 'trim-five-digit-padding',
    source: { kind: 'existing-rule' },
  },
  {
    prefixes: ['SIV'],
    compactSerialNormalization: 'trim-five-digit-padding',
    source: { kind: 'confirmed-example' },
  },
] satisfies { prefixes: string[], compactSerialNormalization: MovieCodeSeries['compactSerialNormalization'], source: MovieCodeSeries['source'] }[]
