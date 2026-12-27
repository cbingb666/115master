const movie = (title, year, id) => ({ title, year: String(year), uniqueIds: [{ type: 'imdb', value: id }] })
const episode = (title, season, number, id) => ({ ...movie(title, 2019, id), kind: 'episodedetails', season, episode: number })
const code = (value, type = 'jav') => ({ title: 'Fixture catalogue entry', uniqueIds: [{ type, value }] })

export const fixtures = [
  { id: 'foreign-work-id', fold: 'development', file: 'Copper Harbor.2020.[imdb-tt9000001].mkv', source: 'Cinemeta', candidate: movie('Copper Harbor', 2020, 'tt9000002'), expected: null },
  { id: 'trusted-id-localization', fold: 'holdout', file: 'Linen Harbor.2020.[imdb-tt9000021].mkv', source: 'Cinemeta', candidate: movie('Puerto de lino', 2022, 'tt9000021'), expected: 'tt9000021' },
  { id: 'different-edition-year', fold: 'development', file: 'Cedar Crossing.2020.mkv', source: 'JustWatch', candidate: movie('Cedar Crossing', 2024, 'tt9000022'), expected: null },
  { id: 'adjacent-release-year', fold: 'holdout', file: 'Wicker Landing.2020.mkv', source: 'JustWatch', candidate: movie('Wicker Landing', 2021, 'tt9000023'), expected: 'tt9000023' },
  { id: 'original-title', fold: 'holdout', file: 'Jade Orchard.2020.mkv', source: 'JustWatch', candidate: { ...movie('玉石果园', 2020, 'tt9000024'), originalTitle: 'Jade Orchard' }, expected: 'tt9000024' },
  { id: 'weak-label', fold: 'development', file: 'Trailer.2020.mkv', source: 'JustWatch', candidate: { title: 'Trailer', uniqueIds: [{ type: 'imdb', value: 'tt9000025' }] }, expected: null },
  { id: 'missing-year-with-title', fold: 'holdout', file: 'Amber Harbor.2020.mkv', source: 'JustWatch', candidate: { title: 'Amber Harbor', uniqueIds: [{ type: 'imdb', value: 'tt9000026' }] }, expected: 'tt9000026' },
  { id: 'wrong-season', fold: 'development', file: 'Silver Weir.S02E03.2022.mkv', source: 'Cinemeta', candidate: episode('Silver Weir', 1, 3, 'tt9000027'), expected: null },
  { id: 'wrong-episode', fold: 'holdout', file: 'Paper Canal.S02E03.2022.mkv', source: 'Cinemeta', candidate: episode('Paper Canal', 2, 4, 'tt9000028'), expected: null },
  { id: 'series-premiere-year', fold: 'holdout', file: 'Tin Lantern.S02E03.2022.mkv', source: 'Cinemeta', candidate: episode('Tin Lantern', 2, 3, 'tt9000029'), expected: 'tt9000029' },
  { id: 'different-code', fold: 'development', file: 'QRP-112.mkv', source: 'JavBus', candidate: code('QRP-114'), expected: null },
  { id: 'vendor-prefix', fold: 'holdout', file: '200ABC-123.mkv', source: 'JavBus', candidate: code('261ABC-123'), expected: null },
  { id: 'short-code', fold: 'holdout', file: '200XYZ-123.mkv', source: 'JavBus', candidate: code('XYZ-123'), expected: 'XYZ-123' },
  { id: 'vendor-catalogue-id', fold: 'holdout', file: 'XYZ-784.mkv', source: 'JavBus', candidate: code('WV-891', 'javbus'), expected: 'WV-891' },
  { id: 'search-year', fold: 'development', file: 'Moss Signal.2024.mkv', source: 'IMDb', suggestions: { 'Moss Signal': [], 'Moss Signal 2024': [{ id: 'tt9000003', l: 'Moss Signal', qid: 'movie', y: 2024 }] }, expected: 'tt9000003' },
  { id: 'search-year-holdout', fold: 'holdout', group: 'birch-beacon', file: 'Birch Beacon.2018.mkv', source: 'IMDb', suggestions: { 'Birch Beacon': [], 'Birch Beacon 2018': [{ id: 'tt9000004', l: 'Birch Beacon', qid: 'movie', y: 2018 }] }, expected: 'tt9000004' },
  { id: 'search-year-edition', fold: 'holdout', group: 'birch-beacon', file: 'Birch Beacon.2018.1080p.mkv', source: 'IMDb', suggestions: { 'Birch Beacon': [], 'Birch Beacon 2018': [{ id: 'tt9000004', l: 'Birch Beacon', qid: 'movie', y: 2018 }] }, expected: 'tt9000004' },
  { id: 'search-ambiguous', fold: 'holdout', file: 'Reed Bridge.2018.mkv', source: 'IMDb', suggestions: { 'Reed Bridge': [], 'Reed Bridge 2018': [{ id: 'tt9000031', l: 'Reed Bridge', qid: 'movie', y: 2018 }, { id: 'tt9000032', l: 'Reed Bridge', qid: 'movie', y: 2018 }] }, expected: null },
  { id: 'search-weak', fold: 'holdout', file: 'Granite Mist.2018.mkv', source: 'IMDb', suggestions: { 'Granite Mist': [], 'Granite Mist 2018': [{ id: 'tt9000033', l: 'Granite Mist Returns', qid: 'movie', y: 2018 }] }, expected: null },
  { id: 'search-primary', fold: 'holdout', file: 'Velvet Gate.2018.mkv', source: 'IMDb', suggestions: { 'Velvet Gate': [{ id: 'tt9000006', l: 'Velvet Gate', qid: 'movie', y: 2018 }] }, expected: 'tt9000006' },
  { id: 'search-unavailable', fold: 'holdout', file: 'Clay Tower.2018.mkv', source: 'IMDb', suggestions: {}, expected: 'unknown' },
]

export const queueCases = [
  { id: 'steady', fold: 'development', count: 6, interval: 1_800, duration: 300 },
  { id: 'burst', fold: 'holdout', count: 16, interval: 0, duration: 260, foreground: 650, cancel: 15 },
  { id: 'mixed', fold: 'holdout', count: 16, interval: 325, duration: 420, foreground: 1_400, mixed: true },
  { id: 'slow-tail', fold: 'holdout', count: 13, interval: 150, duration: 170, tail: 2_400, foreground: 850 },
  { id: 'miss-and-conflict', fold: 'holdout', count: 14, interval: 0, duration: 640, misses: true, conflicts: true },
]
