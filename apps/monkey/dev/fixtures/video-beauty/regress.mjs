import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { EXTERNAL_CDN_ASSETS, isCdnUrl } from '@115master/shared/cdn'
import { chromium } from 'playwright'
import { build } from 'vite'
import { summarize } from './regress-summary.mjs'

const fixtureDir = dirname(fileURLToPath(import.meta.url))
const app = resolve(fixtureDir, '../../..')
const dataDir = join(fixtureDir, 'data.local')
const videoColorRoot = resolve(app, '../../packages/player-features/src/videoColor')
const engineDir = join(videoColorRoot, 'engine')
const beautyDir = join(videoColorRoot, 'beauty')
const playerFeaturesRequire = createRequire(import.meta.resolve('@115master/player-features'))
const visionBundle = join(dirname(playerFeaturesRequire.resolve('@mediapipe/tasks-vision')), 'vision_bundle.mjs')
const wasmDir = dirname(playerFeaturesRequire.resolve('@mediapipe/tasks-vision/vision_wasm_internal.wasm'))
const origin = 'http://127.0.0.1:5279'
const mediaPipeSkinModelUrl = new URL(EXTERNAL_CDN_ASSETS.mediaPipeSkinModel)
const model = basename(mediaPipeSkinModelUrl.pathname)
const defaults = ['none', 'smoothing']
const input = parseArgs({ options: {
  'split': { type: 'string', default: 'development' },
  'renderer': { type: 'string', default: 'candidate' },
  'baseline': { type: 'string', default: join(dataDir, 'baseline/renderBeauty.ts') },
  'model-dir': { type: 'string', default: process.env.MODEL_DIR ?? join(dataDir, 'cache') },
  'model-file': { type: 'string' },
  'effects': { type: 'string', default: defaults.join(',') },
  'strength': { type: 'string', default: '1' },
  'ids': { type: 'string' },
  'limit': { type: 'string' },
  'png': { type: 'string' },
  'output': { type: 'string' },
  'list-samples': { type: 'boolean' },
  'summarize': { type: 'string' },
  'gpu': { type: 'boolean' },
  'help': { type: 'boolean' },
} }).values

if (input.help) {
  console.log(`Usage: node apps/monkey/dev/fixtures/video-beauty/regress.mjs [options]
  --split development|holdout|all        Default: development
  --renderer candidate|baseline|both    Default: candidate
  --baseline PATH                        Frozen renderBeauty.ts
  --model-dir PATH                       Local MediaPipe model directory. Default: data.local/cache
  --model-file PATH                      Local TFLite model file. Overrides --model-dir
  --effects ${defaults.join(',')}
  --strength 0..1                        Smoothing strength. Default: 1
  --ids PREFIX,PREFIX                    Select IDs within the requested split
  --limit COUNT                          Limit selected fixtures after ID filtering
  --png PREFIX,REVIEW_SLICE              Save full-resolution PNGs for matching fixtures
  --output DIRECTORY                     Relative to data.local. Defaults to a dated directory
  --gpu                                  Use hardware Vulkan through system Chrome
  --list-samples                         Print selected IDs and parent groups without rendering
  --summarize RESULTS_JSON               Rebuild summary.json for an existing local run`)
  process.exit(0)
}

const effects = [...new Set(input.effects.split(','))]
const strength = Number(input.strength)
const limit = input.limit === undefined ? Infinity : Number(input.limit)
if (!['development', 'holdout', 'all'].includes(input.split) || !['candidate', 'baseline', 'both'].includes(input.renderer)
  || !effects.every(effect => defaults.includes(effect)) || !(strength >= 0 && strength <= 1)
  || (input.limit !== undefined && (!Number.isInteger(limit) || limit < 1))) {
  throw new Error('Invalid arguments. Check --help.')
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

function lumaBand(luma) {
  return luma < 85 ? 'dark' : luma < 145 ? 'mid' : 'bright'
}

function assertLocalOutput(path) {
  if (!path.startsWith(dataDir + sep))
    throw new Error('Results must be saved below data.local')
}

function makeSplit(samples) {
  const byId = new Map(samples.map(sample => [sample.id, sample]))
  function parentOf(sample) {
    let parent = sample
    const seen = new Set()
    while (parent.recipe) {
      seen.add(parent.id)
      const next = byId.get(parent.recipe.parent)
      if (!next || seen.has(next.id))
        throw new Error(`Invalid parent chain for ${sample.id}`)
      parent = next
    }
    return parent
  }
  function parentKey(parent) {
    const { source, source_id: id } = parent
    if (!['ffhq', 'celeba', 'fairface'].includes(source) || !Number.isSafeInteger(id) || id < 0)
      throw new Error(`Invalid source identity for ${parent.id}`)
    return `${source}:${id}`
  }
  const groups = new Map()
  for (const sample of samples) {
    const parent = parentOf(sample)
    const key = parentKey(parent)
    const group = groups.get(key) ?? { key, parent, samples: [] }
    group.samples.push(sample)
    groups.set(key, group)
  }
  const strata = new Map()
  for (const group of groups.values()) {
    const { parent } = group
    const recipes = group.samples.map(sample => sample.recipe?.kind)
    const stratum = recipes.includes('frame')
      ? 'derived:frame'
      : recipes.some(kind => kind === 'spots' || kind === 'pores')
        ? 'derived:detail'
        : parent.source_group
          ? `fairface:${parent.source_group.race}`
          : `${parent.source}:${parent.framing ?? ''}:${lumaBand(parent.review_proxies.mean_luma)}`
    const keys = strata.get(stratum) ?? []
    keys.push(group.key)
    strata.set(stratum, keys)
  }
  const holdout = new Set()
  for (const [stratum, keys] of strata) {
    const ordered = keys.map(key => [hash(`beauty-v1:${stratum}:${key}`), key]).sort()
    const count = keys.length > 1 ? Math.max(1, Math.round(keys.length * 0.25)) : 0
    for (const [, key] of ordered.slice(0, count))
      holdout.add(key)
  }
  return samples.map((sample) => {
    const parent = parentOf(sample)
    const group = parentKey(parent)
    return { ...sample, group, regressionSplit: holdout.has(group) ? 'holdout' : 'development', parentSource: parent.source }
  })
}

function matches(id, prefixes) {
  return prefixes?.split(',').some(prefix => prefix && id.startsWith(prefix)) ?? false
}

async function loadObservations() {
  const path = join(dataDir, 'review/observations.csv')
  try {
    await access(path)
  }
  catch {
    return new Map()
  }
  const code = 'import csv,json,sys\nwith open(sys.argv[1], newline="", encoding="utf-8-sig") as file:\n    print(json.dumps(list(csv.DictReader(file))))'
  const records = JSON.parse(execFileSync('python3', ['-c', code, path], { encoding: 'utf8' }))
  const fields = ['scene', 'framing', 'lighting', 'apparent_skin_tone', 'texture', 'pose', 'occlusion']
  return new Map(records.map((record) => {
    const categories = Object.fromEntries(fields.filter(field => record[field]?.trim()).map(field => [field, record[field].trim()]))
    const rectangles = {}
    for (const [key, label] of Object.entries({ spot_regions_xyxy: 'reviewedSpots', preserve_regions_xyxy: 'reviewedPreserve', pore_regions_xyxy: 'reviewedPores' })) {
      if (!record[key]?.trim())
        continue
      const parsed = JSON.parse(record[key])
      const boxes = Array.isArray(parsed) && (!parsed.length || Array.isArray(parsed[0])) ? parsed : [parsed]
      if (!boxes.every(box => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[0] < box[2] && box[1] < box[3]))
        throw new Error(`Invalid ${key} for ${record.id}`)
      rectangles[label] = boxes
    }
    return [record.id, { categories, rectangles }]
  }))
}

function baselineImports(baselineDir) {
  return {
    name: 'fixture-baseline-imports',
    async resolveId(source, importer) {
      if (!importer?.startsWith(baselineDir + sep) || !source.startsWith('.'))
        return null
      const file = resolve(dirname(importer), extname(source) ? source : `${source}.ts`)
      const fileName = basename(file)
      for (const candidate of [file, resolve(engineDir, fileName), resolve(beautyDir, fileName)]) {
        try {
          await access(candidate)
          return candidate
        }
        catch {}
      }
      return null
    },
  }
}

async function bundle(entry, format, plugins = []) {
  const [result] = await build({
    root: app,
    configFile: false,
    logLevel: 'warn',
    plugins,
    build: { write: false, lib: { entry, formats: [format], name: 'BeautyFixture' } },
  })
  return result.output.find(chunk => chunk.isEntry).code
}

async function main() {
  if (input.summarize) {
    const resultsPath = resolve(input.summarize)
    assertLocalOutput(resultsPath)
    const { samples } = JSON.parse(await readFile(resultsPath, 'utf8'))
    const path = join(dirname(resultsPath), 'summary.json')
    await writeFile(path, JSON.stringify(summarize(samples)))
    console.log(path)
    return
  }

  const catalog = JSON.parse(await readFile(join(dataDir, 'catalog.json'), 'utf8'))
  const allSamples = makeSplit(catalog.samples)
  const selected = allSamples.filter(sample => (input.split === 'all' || input.split === sample.regressionSplit)
    && (!input.ids || matches(sample.id, input.ids))).slice(0, limit)
  if (!selected.length)
    throw new Error('No fixtures matched the requested split and ID filters')
  if (input['list-samples']) {
    for (const sample of selected)
      console.log(`${sample.regressionSplit}\t${sample.group}\t${sample.id}`)
    return
  }

  const output = resolve(dataDir, input.output ?? `runs/${new Date().toISOString().replaceAll(':', '-')}`)
  assertLocalOutput(output)
  const modelPath = resolve(input['model-file'] ?? join(input['model-dir'], model))
  const modelBytes = await readFile(modelPath).catch((error) => {
    if (error.code !== 'ENOENT')
      throw error
    throw new Error(`MediaPipe model is missing at ${modelPath}. Specify the local TFLite file with --model-file or its directory with --model-dir.`)
  })
  const names = input.renderer === 'both' ? ['baseline', 'candidate'] : [input.renderer]
  const baseline = resolve(input.baseline)
  const artifacts = new Map(await Promise.all([
    ['analyzer', bundle(join(beautyDir, 'analyze.worker.ts'), 'iife')],
    ['regress-browser', readFile(join(fixtureDir, 'regress-browser.mjs'), 'utf8')],
    ['regress-renderer', readFile(join(fixtureDir, 'regress-renderer.mjs'), 'utf8')],
    ...names.map(name => [name, name === 'baseline'
      ? bundle(baseline, 'es', [baselineImports(dirname(baseline))])
      : bundle(join(engineDir, 'index.ts'), 'es')]),
  ].map(async ([name, contents]) => [name, await contents])))
  const pngSlices = (input.png ?? '').split(',').flatMap(value => catalog.review_slices[value] ?? [])
  const observations = await loadObservations()
  const byId = new Map(allSamples.map(sample => [sample.id, sample]))
  const fixtures = selected.map((sample) => {
    const parent = sample.recipe?.kind !== 'frame' && byId.get(sample.recipe?.parent)
    return {
      sample,
      masks: { ...parent?.masks, ...sample.masks },
      observations: observations.get(sample.id),
      keepPng: matches(sample.id, input.png) || pngSlices.includes(sample.id),
    }
  })
  const mediaPaths = new Set(fixtures.flatMap(({ sample, masks }) => [sample.image, sample.reference, ...Object.values(masks)]
    .filter(Boolean)
    .map(record => record.path)))

  await mkdir(output, { recursive: true })
  const incremental = join(output, 'samples.ndjson')
  await writeFile(incremental, '')
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    ...(input.gpu && !process.env.CHROME_PATH ? { channel: 'chrome' } : {}),
    args: input.gpu ? ['--enable-gpu', '--use-angle=vulkan'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  const rows = []
  let environment
  try {
    const context = await browser.newContext()
    await context.route('**/*', (route) => {
      const requestUrl = route.request().url()
      const { origin: host, pathname } = new URL(requestUrl)
      const name = basename(pathname)
      if (host === origin) {
        if (pathname === '/')
          return route.fulfill({ contentType: 'text/html', body: '' })
        const script = artifacts.get(name.replace(/\.m?js$/, ''))
        if (script)
          return route.fulfill({ contentType: 'text/javascript', body: script })
        const path = pathname.slice(1)
        if (mediaPaths.has(path))
          return route.fulfill({ path: join(dataDir, path), contentType: extname(path) === '.jpg' ? 'image/jpeg' : 'image/png' })
      }
      const headers = { 'access-control-allow-origin': '*' }
      if (isCdnUrl(requestUrl) && pathname.startsWith('/npm/@mediapipe/tasks-vision@')) {
        if (name === basename(visionBundle))
          return route.fulfill({ path: visionBundle, headers, contentType: 'text/javascript' })
        if (pathname.includes('/wasm/') && /\.(?:js|wasm)$/.test(name))
          return route.fulfill({ path: join(wasmDir, name), headers, contentType: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' })
      }
      if (host === mediaPipeSkinModelUrl.origin && name === model)
        return route.fulfill({ body: modelBytes, headers, contentType: 'application/octet-stream' })
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', error => console.warn(error.message))
    await page.goto(origin)
    environment = { ...await page.evaluate(async ({ names, effects, strength }) => {
      const { start } = await import('/regress-browser.js')
      window.regression = await start({ names, effects, strength })
      return window.regression.environment
    }, { names, effects, strength }), browser: browser.version() }
    console.log(`Rendering ${selected.length} ${input.split} fixtures (${names.join(', ')}). Output ${output}`)
    for (const [index, { sample, masks, keepPng, observations }] of fixtures.entries()) {
      const { id, group, regressionSplit, source, parentSource, source_group, width, height, framing, recipe, face_width_ratio, yaw_proxy, review_proxies } = sample
      const row = {
        id,
        group,
        split: regressionSplit,
        source,
        parentSource,
        width,
        height,
        sourceGroup: source_group,
        scene: recipe?.profile ?? recipe?.kind ?? framing ?? source,
        quality: recipe?.quality,
        framing: recipe?.framing ?? framing,
        luma: review_proxies.mean_luma,
        lumaBand: lumaBand(review_proxies.mean_luma),
        faceWidthRatio: face_width_ratio,
        yawProxy: yaw_proxy,
        observations: observations?.categories,
      }
      try {
        const result = await page.evaluate(async fixture => window.regression.run(fixture), {
          sample: { image: sample.image, reference: sample.reference, width, height },
          masks,
          keepPng,
          rectangles: observations?.rectangles ?? {},
        })
        const { images, ...scores } = result
        Object.assign(row, scores)
        if (images) {
          const destination = join(output, 'png', id)
          await mkdir(destination, { recursive: true })
          await Promise.all(Object.entries(images).map(([name, base64]) => writeFile(join(destination, `${name}.png`), Buffer.from(base64, 'base64'))))
        }
      }
      catch (error) {
        row.error = error.message
      }
      rows.push(row)
      await appendFile(incremental, `${JSON.stringify(row)}\n`)
      if (row.error || row.errors?.length)
        console.warn(id, row.error ?? row.errors)
      if ((index + 1) % 10 === 0 || index + 1 === fixtures.length)
        console.log(`${index + 1}/${fixtures.length}`)
    }
  }
  finally {
    await browser.close()
    const results = {
      options: { split: input.split, effects, strength, names },
      environment,
      modelSha256: hash(modelBytes),
      fixtureIndex: catalog.index_sha256,
      artifacts: Object.fromEntries([...artifacts].map(([name, source]) => [name, hash(source)])),
      samples: rows,
    }
    const summary = summarize(rows)
    await writeFile(join(output, 'results.json'), JSON.stringify(results, null, 2))
    await writeFile(join(output, 'summary.json'), JSON.stringify(summary))
    for (const [split, { all }] of Object.entries(summary))
      console.log(`${split}: ${all.fixtures} fixtures, ${all.sourcePhotos} source photos, ${all.noMask} without a mask, ${all.renderErrors} failed`)
  }
  const failed = rows.filter(row => row.error || row.errors?.length)
  console.log(`Finished ${rows.length} fixtures. ${join(output, 'results.json')}`)
  if (failed.length)
    process.exitCode = 1
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
