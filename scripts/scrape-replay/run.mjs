import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { mock } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { fixtures, queueCases } from './cases.mjs'

const [repo, fold = 'all', privateRoot] = process.argv.slice(2)
assert(repo && ['all', 'development', 'holdout'].includes(fold))
function moduleAt(path) {
  // eslint-disable-next-line no-restricted-syntax -- Load compiled packages from the local revision being replayed.
  return import(pathToFileURL(resolve(repo, 'packages', path)))
}
const [sources, service, code, library, index] = await Promise.all([
  moduleAt('movie-source/dist/index.js'),
  moduleAt('movie-source/dist/service/index.js'),
  moduleAt('movie-code/dist/index.js'),
  moduleAt('media-library/dist/index.js'),
  moduleAt('file-index/dist/index.js'),
])
const epoch = 1_800_000_000_000
function start() {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: epoch })
}

function time() {
  return Date.now() - epoch
}

function noNetwork() {
  throw new Error('Offline response required')
}
const sourceId = index.createSourceId('bisync', 'fixture')
const categories = ['movie', 'tv_episode', 'anime', 'jav_code']
const defaults = process.env.SCRAPE_REPLAY_DEFAULTS === '1'
function variants(selected) {
  return {
    version: 1,
    nfoEnabled: false,
    enabledSources: selected,
    categoryOrders: Object.fromEntries(categories.map(category => [category, selected])),
  }
}

function engine(transport = noNetwork, createClient) {
  return sources.createScraperEngine({
    config: { getSnapshot: () => ({
      javOrigins: sources.DEFAULT_JAV_ORIGINS,
      stashDB: service.DEFAULT_STASHDB_CONFIG,
      thePornDB: service.DEFAULT_THEPORNDB_CONFIG,
    }) },
    transports: { anonymous: transport, credential: transport, bounded: transport },
    imdbYearFallback: !defaults,
    strictCandidateTitleEvidence: !defaults,
    createClient,
  })
}

function result(source, movie) {
  return { movie, provider: { id: source, name: source }, sources: [source] }
}

async function drive(promise, horizon = 40_000) {
  let done = false
  let failure
  void promise.then(() => {
    done = true
  }, (error) => {
    failure = error
    done = true
  })
  for (let i = 0; i <= horizon; i += 25) {
    await setImmediate()
    if (done)
      break
    mock.timers.tick(25)
  }
  if (failure)
    throw failure
  assert(done, 'Virtual replay did not settle')
  return promise
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

async function runFixture(row) {
  let requests = 0
  let unavailable = false
  const keywords = []
  const transport = async (url, init) => {
    const request = new URL(url)
    assert.equal(request.origin, sources.IMDB_SUGGEST_ORIGIN)
    const keyword = decodeURIComponent(request.pathname.split('/').at(-1).slice(0, -5))
    keywords.push(keyword)
    requests++
    await sleep(100, init.signal)
    if (!Object.hasOwn(row.suggestions, keyword)) {
      unavailable = true
      return new Response(null, { status: 503 })
    }
    return Response.json({ d: row.suggestions[keyword] })
  }
  const scraper = row.suggestions
    ? engine(transport)
    : engine(noNetwork, source => ({
        lookup: async (_query, { signal }) => {
          requests++
          await sleep(100, signal)
          return row.candidate ? result(source, row.candidate) : undefined
        },
      }))
  start()
  try {
    const identity = code.identifyMedia({ filename: row.file })
    const done = await drive(scraper.scrapeOne({
      input: { fileName: row.file, identity },
      policy: variants([row.source]),
      priority: 0,
      signal: new AbortController().signal,
    }))
    return {
      id: row.id,
      group: row.group ?? row.id,
      fold: row.fold,
      expected: row.expected,
      bound: done.status === 'matched' ? done.result.movie.uniqueIds?.[0]?.value ?? 'unidentified' : null,
      status: unavailable ? 'no_response' : done.status,
      elapsedMs: time(),
      requests,
      keywords,
    }
  }
  finally {
    scraper.dispose()
    mock.timers.reset()
  }
}

async function runQueue(scenario) {
  const rows = []
  const events = []
  const byTitle = new Map()
  const store = library.createMemoryMediaLibraryStore()
  const clock = { now: () => Date.now(), setTimeout, clearTimeout }
  const controllers = new Map()
  const createRecord = (source, row) => result(source, {
    title: row.title,
    year: row.conflict ? '2025' : '2020',
    uniqueIds: [{ type: 'imdb', value: row.expected ?? `tt800${row.id}` }],
  })
  const transport = async (url, { signal }) => {
    const [, id, title] = new URL(url).pathname.split('/')
    const row = byTitle.get(title)
    assert(row)
    const event = { row: row.id, source: id, priority: row.foreground ? 0 : 3, start: time() }
    events.push(event)
    try {
      await sleep(row.duration, signal)
      return Response.json(row.empty ? null : createRecord(id, row))
    }
    finally {
      event.end = time()
    }
  }
  start()
  // Use the mocked timers for both the scheduler clock and the source pool.
  clock.setTimeout = setTimeout
  clock.clearTimeout = clearTimeout
  const scraper = engine(transport, (source, _config, pacedTransport) => ({
    lookup: async ({ media }, { signal }) => {
      const response = await pacedTransport(`https://offline.invalid/${source}/${encodeURIComponent(media.title)}`, { signal })
      return await response.json() ?? undefined
    },
  }))
  /** Map encoded transport keys to rows, separately from expected work IDs. */
  const indexReader = { listSiblings: async () => [] }
  const queue = library.createMediaScrapeScheduler({
    store,
    scraper,
    clock,
    indexReader,
    maxAutoRetries: 0,
    random: () => 0,
    getPolicy: () => variants(['Douban']),
    isBackgroundAllowed: () => true,
  })
  const resultByUid = new Map()
  function trackBindings(bindings) {
    for (const binding of bindings) {
      if (binding.status !== 'pending')
        resultByUid.set(binding.fileUid, { binding, completedAt: time() })
    }
  }
  const commitMatch = store.commitMatch.bind(store)
  store.commitMatch = async (record, bindings, startedAt) => {
    const saved = await commitMatch(record, bindings, startedAt)
    trackBindings(bindings)
    return saved
  }
  const upsertBindings = store.upsertBindings.bind(store)
  store.upsertBindings = async (bindings) => {
    await upsertBindings(bindings)
    trackBindings(bindings)
  }

  async function arrive(row) {
    assert.equal(time(), row.arrival, 'Arrival dispatched outside its scheduled virtual time')
    const fileName = `${row.title}.2020${row.episodic ? '.S01E02' : ''}.mkv`
    const parsed = code.identifyMedia({ filename: fileName }).parsed
    assert(parsed.title, row.id)
    byTitle.set(encodeURIComponent(parsed.title), row)
    const binding = {
      fileUid: index.createFileUid(sourceId, row.id),
      sourceId,
      fileSnapshot: { name: fileName, path: `/${fileName}`, parentNativeId: null, sizeBytes: 10, modifiedAtMs: epoch },
      parsedIdentity: parsed,
      qualityTags: [],
      presence: 'present',
      status: 'pending',
      policyVersion: 1,
      retryCount: 0,
      updatedAtMs: Date.now(),
    }
    row.uid = binding.fileUid
    await store.upsertBindings([binding])
    if (row.foreground) {
      const ctl = new AbortController()
      controllers.set(row.uid, ctl)
      await queue.requestForeground(binding, 0, { signal: ctl.signal })
    }
    else {
      queue.enqueueBackground([row.uid], 3, { categories: new Map([[row.uid, parsed.category]]) })
    }
  }

  try {
    for (let i = 0; i < scenario.count; i++) {
      const empty = scenario.misses && i % 5 === 2
      const conflict = scenario.conflicts && i % 5 === 3
      rows.push({
        id: String(i),
        arrival: i * scenario.interval,
        duration: (scenario.tail && i % 4 === 0 ? scenario.tail : scenario.duration) + (i % 4) * 75,
        title: `Replay ${scenario.id.replaceAll('-', ' ')} ${String.fromCharCode(65 + i)} Harbor`,
        expected: empty || conflict ? null : `tt800${i}`,
        empty,
        conflict,
        episodic: scenario.mixed && i % 2 === 1,
      })
    }
    if (scenario.foreground !== undefined)
      rows.push({ id: '999', arrival: scenario.foreground, duration: 150, title: `Replay ${scenario.id.replaceAll('-', ' ')} Foreground Harbor`, expected: 'tt800999', foreground: true })
    const arrivals = rows.map((row) => {
      if (row.arrival === 0)
        return arrive(row)
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          void arrive(row).then(resolve, reject)
        }, row.arrival)
      })
    })
    if (scenario.cancel !== undefined) {
      const row = rows[scenario.cancel]
      row.cancelled = true
      setTimeout(() => {
        queue.removeFromBackground([row.uid])
      }, 25)
    }
    await drive(Promise.all(arrivals))
    for (let t = time(); t < 40_000 && !rows.every(row => row.cancelled || resultByUid.has(row.uid)); t += 25) {
      mock.timers.tick(25)
      await setImmediate()
    }
    const flow = sources.getMemberFlowPolicy('Douban')
    for (const [i, event] of events.entries()) {
      const previous = events[i - 1]
      const interval = event.priority === 0 ? flow.pacing.foregroundMinIntervalMs : flow.pacing.backgroundMinIntervalMs
      assert(!previous || (event.start >= previous.start + interval && event.start >= previous.end), 'Source pacing or concurrency violated')
    }
    assert(!events.some(event => rows.find(row => row.id === event.row).cancelled), 'Cancelled queued item made a request')

    return rows.map((row) => {
      const completed = resultByUid.get(row.uid)
      const binding = completed?.binding
      const requests = events.filter(event => event.row === row.id).length
      return {
        id: `${scenario.id}-${row.id}`,
        group: `${scenario.id}-${row.id}`,
        fold: scenario.fold,
        foreground: row.foreground ?? false,
        expected: row.cancelled ? 'unknown' : row.expected,
        bound: binding?.mediaKey ? binding.mediaKey.replace(/^imdb:/, '') : null,
        status: row.cancelled
          ? 'cancelled'
          : /排队等待超时/.test(binding?.failureReason)
            ? 'queue_timeout'
            : /超时/.test(binding?.failureReason)
              ? 'timeout'
              : binding?.status === 'unmatched' && !requests ? 'not_started' : binding?.status ?? 'pending',
        elapsedMs: completed === undefined ? null : completed.completedAt - row.arrival,
        persistedMs: binding?.elapsedMs ?? null,
        requests,
      }
    })
  }
  finally {
    for (const controller of controllers.values())
      controller.abort()
    queue.dispose()
    scraper.dispose()
    mock.timers.reset()
  }
}

async function readPrivate(root) {
  const part0 = join(root, 'sol-shard0-released')
  const other = join(root, 'review-task_093fecec3cd0/released')
  const normalized = join(root, 'outputs/task_4fdc08890acf')
  const sources = [
    ...(await readdir(part0)).filter(file => /^compare0-part\d\.jsonl$/.test(file)).sort().map(file => join(part0, file)),
    ...[1, 2, 3].map(i => join(other, `compare${i}.jsonl`)),
  ]
  const verdicts = [
    join(root, 'sol-verdict0-combined.lock.jsonl'),
    ...[1, 2, 3].map(i => join(normalized, `sol-verdict${i}-normalized${i === 2 ? '-final' : ''}.jsonl`)),
  ]
  const manifest = {}
  const read = async (path) => {
    const bytes = await readFile(path)
    manifest[path.slice(root.length + 1)] = createHash('sha256').update(bytes).digest('hex')
    return bytes.toString().trim()
  }
  const holdoutPath = join(root, 'final-holdout.ids')
  const holdout = new Set((await read(holdoutPath)).split('\n'))
  assert.equal(holdout.size, 1143)
  assert.equal(manifest['final-holdout.ids'], '338ddcec5b0a4d087b0a9079360edab848ad39fb4381c8da0aacabef92318e54')
  const labels = new Map()
  for (const path of verdicts) {
    for (const line of (await read(path)).split('\n')) {
      const label = JSON.parse(line)
      if (holdout.has(label.group))
        labels.set(label.id, label.judgment)
    }
  }
  const rows = []
  for (const path of sources) {
    for (const line of (await read(path)).split('\n')) {
      const row = JSON.parse(line)
      if (holdout.has(row.group))
        rows.push(row)
    }
  }
  assert.equal(rows.length, 1486)
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
  assert.equal(labels.size, rows.length)
  assert(rows.every(row => labels.has(row.id)))
  return { rows, labels, manifest }
}

async function replayPrivate(root) {
  const { rows, labels, manifest } = await readPrivate(root)
  const types = { javCode: 'jav', imdb: 'imdb', tmdb: 'tmdb', douban: 'douban', bangumi: 'bangumi' }
  const byGroup = new Map()
  const counts = {}
  for (const row of rows) {
    const label = labels.get(row.id)
    const snapshot = row.frozen_binding
    const historical = row.frozen_bound_work
    const titleYear = row.current_title_year_same_work
    let replay = 'no_recorded_response'
    if (snapshot.status === 'matched' && snapshot.source === 'NFO') {
      replay = 'local_nfo_unavailable'
    }
    else if (snapshot.status === 'matched' && historical && titleYear?.title && snapshot.source) {
      const movie = {
        title: titleYear.title,
        year: titleYear.year ? String(titleYear.year) : undefined,
        uniqueIds: Object.entries(historical.ids)
          .filter(([type, value]) => types[type] && typeof value === 'string')
          .map(([type, value]) => ({ type: types[type], value })),
      }
      let called = false
      const scraper = engine(noNetwork, source => ({
        lookup: async () => {
          called = true
          return result(source, movie)
        },
      }))
      try {
        const done = await scraper.scrapeOne({
          input: { fileName: row.name, parentDirNames: row.parents, identity: code.identifyMedia({ filename: row.name }) },
          policy: variants([snapshot.source]),
          signal: new AbortController().signal,
          priority: 0,
        })
        replay = done.status === 'matched' ? 'kept' : called ? 'rejected' : 'not_routed'
      }
      finally {
        scraper.dispose()
      }
    }
    const key = `${label}/${replay}`
    counts[key] = (counts[key] ?? 0) + 1
    const group = byGroup.get(row.group) ?? new Set()
    group.add(key)
    byGroup.set(row.group, group)
  }
  const groups = {}
  for (const labels of byGroup.values()) {
    const key = [...labels].sort().join(' + ')
    groups[key] = (groups[key] ?? 0) + 1
  }
  return { manifest, files: rows.length, workGroups: byGroup.size, counts, groups }
}

// A bug in the replay must never reach either the network or a credential file.
globalThis.fetch = noNetwork
const selected = row => fold === 'all' || row.fold === fold
const labels = []
for (const row of fixtures.filter(selected))
  labels.push(await runFixture(row))
const queues = []
for (const scenario of queueCases.filter(selected))
  queues.push({ id: scenario.id, rows: await runQueue(scenario) })
const snapshot = privateRoot ? await replayPrivate(resolve(privateRoot)) : undefined
console.log(JSON.stringify({ labels, queues, snapshot }, null, 2))
