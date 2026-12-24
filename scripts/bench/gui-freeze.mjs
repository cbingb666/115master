#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import process from 'node:process'

const ROOT = resolve(import.meta.dirname, '../..')
const require = createRequire(resolve(ROOT, 'apps/monkey/package.json'))
const { chromium } = require('playwright')

function parseArgs(argv) {
  const args = {
    url: 'http://127.0.0.1:5262',
    sizes: [1000],
    failed: 120,
    pending: 0,
    mode: 'both',
    output: '',
    timeoutMs: 60000,
    gate: false,
    check: '',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--url')
      args.url = argv[++i]
    else if (arg === '--sizes')
      args.sizes = argv[++i].split(',').map(Number).filter(Boolean)
    else if (arg === '--failed')
      args.failed = Number(argv[++i])
    else if (arg === '--pending')
      args.pending = Number(argv[++i])
    else if (arg === '--mode')
      args.mode = argv[++i]
    else if (arg === '--output')
      args.output = argv[++i]
    else if (arg === '--timeout')
      args.timeoutMs = Number(argv[++i])
    else if (arg === '--gate')
      args.gate = true
    else if (arg === '--check')
      args.check = argv[++i]
  }
  return args
}

const APP_PERF_INIT_SCRIPT = `(() => {
  const idbOps = new Map()
  let active = false
  const recordOp = (label, method, result, startedAt) => {
    if (!active) return
    let rows = 0
    if (Array.isArray(result)) rows = result.length
    else if (result !== undefined && result !== null) rows = 1
    const key = label + '.' + method
    const stat = idbOps.get(key) || { calls: 0, rows: 0, ms: 0 }
    stat.calls += 1
    stat.rows += rows
    stat.ms += performance.now() - startedAt
    idbOps.set(key, stat)
  }
  const wrap = (proto, method, labelOf) => {
    const original = proto[method]
    if (typeof original !== 'function') return
    proto[method] = function (...args) {
      const startedAt = performance.now()
      const req = original.apply(this, args)
      if (active) {
        req.addEventListener('success', () => recordOp(labelOf(this), method, req.result, startedAt))
      } else {
        const listener = () => {
          if (active) recordOp(labelOf(this), method, req.result, startedAt)
        }
        req.addEventListener('success', listener)
      }
      return req
    }
  }
  if (typeof IDBObjectStore !== 'undefined') {
    wrap(IDBObjectStore.prototype, 'get', s => s.name)
    wrap(IDBObjectStore.prototype, 'getAll', s => s.name)
    wrap(IDBObjectStore.prototype, 'getAllKeys', s => s.name)
    wrap(IDBIndex.prototype, 'get', i => i.objectStore.name + '.' + i.name)
    wrap(IDBIndex.prototype, 'getAll', i => i.objectStore.name + '.' + i.name)
    wrap(IDBIndex.prototype, 'getAllKeys', i => i.objectStore.name + '.' + i.name)
  }
  const perf = {
    t0: 0,
    longTasks: [],
    frames: [],
    lastFrame: 0,
    rafId: 0,
    observer: null,
    start() {
      this.t0 = performance.now()
      this.longTasks = []
      this.frames = []
      this.lastFrame = 0
      idbOps.clear()
      active = true
      if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        this.observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) this.longTasks.push({ start: entry.startTime, duration: entry.duration })
        })
        this.observer.observe({ entryTypes: ['longtask'] })
      }
      const loop = (ts) => {
        if (!active) return
        if (this.lastFrame > 0) this.frames.push(ts - this.lastFrame)
        this.lastFrame = ts
        this.rafId = requestAnimationFrame(loop)
      }
      this.rafId = requestAnimationFrame(loop)
    },
    stop() {
      active = false
      cancelAnimationFrame(this.rafId)
      if (this.observer) { this.observer.disconnect(); this.observer = null }
      return this.snapshot()
    },
    snapshot() {
      const sorted = [...this.frames].sort((a, b) => a - b)
      const p = q => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0
      const lt = this.longTasks
      const ops = [...idbOps.entries()]
      let idbCalls = 0, idbRows = 0, idbMs = 0
      const opMap = {}
      for (const [key, stat] of ops) {
        idbCalls += stat.calls; idbRows += stat.rows; idbMs += stat.ms
        opMap[key] = { calls: stat.calls, rows: stat.rows, ms: Math.round(stat.ms * 10) / 10 }
      }
      return {
        wallMs: Math.round((performance.now() - this.t0) * 10) / 10,
        longTaskCount: lt.length,
        longTaskTotalMs: Math.round(lt.reduce((s, e) => s + e.duration, 0) * 10) / 10,
        longTaskMaxMs: Math.round(lt.reduce((s, e) => Math.max(s, e.duration), 0) * 10) / 10,
        longTaskOver100Ms: lt.filter(e => e.duration > 100).length,
        longTaskOver1000Ms: lt.filter(e => e.duration > 1000).length,
        frameCount: sorted.length,
        frameP50Ms: Math.round(p(0.5) * 10) / 10,
        frameP95Ms: Math.round(p(0.95) * 10) / 10,
        frameMaxMs: Math.round((sorted[sorted.length - 1] || 0) * 10) / 10,
        jankFramesOver50Ms: sorted.filter(f => f > 50).length,
        jankFramesOver200Ms: sorted.filter(f => f > 200).length,
        idbCalls,
        idbRows,
        idbMs: Math.round(idbMs * 10) / 10,
        idbOps: opMap,
        domNodes: document.querySelectorAll('*').length,
        auditRows: document.querySelectorAll('[data-ml-audit-row]').length,
      }
    },
  }
  window.__benchPerf = perf
})()`

async function waitForAudit(page, timeout) {
  await page.locator('[data-media-library-audit]').waitFor({ state: 'visible', timeout })
}

async function readAuditCounts(page) {
  return await page.evaluate(() => {
    const read = (key) => {
      const el = document.querySelector(`[data-ml-audit-count="${key}"]`)
      return el ? Number(el.textContent || 0) : null
    }
    return {
      all: read('all'),
      matched: read('matched'),
      unmatched: read('unmatched'),
      failed: read('failed'),
    }
  })
}

async function runUiScenario(browser, args, size) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(String(error?.message || error)))
  page.on('console', (msg) => {
    if (msg.type() === 'error')
      errors.push(msg.text().slice(0, 300))
  })
  try {
    const seed = await (async () => {
      await page.goto(`${args.url}/bench.html`, { waitUntil: 'load', timeout: args.timeoutMs })
      await page.waitForFunction(() => Boolean(window.__guiBench), null, { timeout: args.timeoutMs })
      const stats = await page.evaluate(opts => window.__guiBench.seedApp(opts), {
        size,
        pending: args.pending,
        failed: args.failed,
      })
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('115Master_gallery_') || key.startsWith('115Master_media_library_'))
            localStorage.removeItem(key)
        }
      })
      return stats
    })()

    let storeMicro = null
    if (args.mode === 'both' || args.mode === 'store') {
      storeMicro = await page.evaluate(() => window.__guiBench.runStoreMicro({}))
    }
    if (args.mode === 'store') {
      await page.close()
      return { size, seed, storeMicro, errors }
    }

    await page.addInitScript(APP_PERF_INIT_SCRIPT)
    await page.goto(`${args.url}/#/drive/0`, { waitUntil: 'load', timeout: args.timeoutMs })

    const libButton = page.locator('[aria-label^="影库"]').first()
    await libButton.waitFor({ state: 'visible', timeout: args.timeoutMs })
    await page.waitForTimeout(300)

    // Measure opening the audit view on default tab
    await page.locator('[aria-label^="影库"]').first().click()
    await page.locator('[data-ml-results-btn]').waitFor({ state: 'visible', timeout: args.timeoutMs })
    await page.evaluate(() => window.__benchPerf.start())
    await page.locator('[data-ml-results-btn]').click()
    await waitForAudit(page, args.timeoutMs)
    await page.locator('[data-ml-audit-row]').first().waitFor({ state: 'visible', timeout: args.timeoutMs }).catch(() => {})
    const auditOpen = await page.evaluate(() => window.__benchPerf.stop())

    const initialCounts = await readAuditCounts(page)

    /** Retry-failed scrape wave while audit view is open */
    let retryTrigger = null
    if (args.failed > 0) {
      const failedTab = page.locator('[data-ml-audit-tabs] input[aria-label="失败"]')
      await failedTab.waitFor({ state: 'visible', timeout: args.timeoutMs })
      await failedTab.click({ force: true })
      await page.locator('[data-ml-retry-failed]').waitFor({ state: 'visible', timeout: args.timeoutMs })
      await page.waitForTimeout(200)
      const before = await readAuditCounts(page)
      await page.evaluate(() => window.__benchPerf.start())
      const clickStart = Date.now()
      await page.locator('[data-ml-retry-failed]').click()
      const targetMatched = (before.matched ?? 0) + args.failed
      let completed = false
      let timedOut = false
      const deadline = Date.now() + args.timeoutMs
      while (Date.now() < deadline) {
        const counts = await readAuditCounts(page).catch(() => null)
        if (counts && counts.matched !== null && counts.matched >= targetMatched && counts.failed === 0) {
          completed = true
          break
        }
        await page.waitForTimeout(150)
      }
      if (!completed)
        timedOut = true
      await page.waitForTimeout(300)
      const perf = await page.evaluate(() => window.__benchPerf.stop()).catch(() => null)
      retryTrigger = {
        before,
        targetMatched,
        completed,
        timedOut,
        completionMs: Date.now() - clickStart,
        perf,
      }
    }

    await page.screenshot({ path: `/tmp/gui-freeze-${size}.png` }).catch(() => {})
    await page.close()
    return { size, seed, storeMicro, auditOpen, initialCounts, retryTrigger, errors }
  }
  catch (error) {
    await page.close().catch(() => {})
    return { size, error: String(error?.stack || error), errors }
  }
}

/** 固定口径回归门禁：合成数据规模下不允许出现长任务/大量行反序列化或超时，阈值按 3k 实测与基线留出余量 */
function evaluateGate(payload) {
  const failures = []
  for (const result of payload.results ?? []) {
    const size = result.size ?? 0
    if (result.error) {
      failures.push(`size=${size}: scenario error: ${result.error.split('\n')[0]}`)
      continue
    }
    if (result.errors?.length)
      failures.push(`size=${size}: page errors: ${result.errors.slice(0, 3).join(' | ')}`)
    const audit = result.auditOpen
    if (audit) {
      if (audit.longTaskTotalMs > 250)
        failures.push(`size=${size}: auditOpen longTaskTotalMs=${audit.longTaskTotalMs} > 250`)
      if (audit.longTaskOver100Ms > 0)
        failures.push(`size=${size}: auditOpen longTaskOver100Ms=${audit.longTaskOver100Ms}`)
      if (audit.idbRows > size)
        failures.push(`size=${size}: auditOpen idbRows=${audit.idbRows} > ${size}`)
      if (!audit.auditRows)
        failures.push(`size=${size}: auditOpen rendered no audit rows`)
    }
    const retry = result.retryTrigger
    if (retry) {
      if (retry.timedOut || !retry.completed)
        failures.push(`size=${size}: retry did not complete`)
      const completionLimit = Math.max(15_000, size * 5)
      if (retry.completionMs > completionLimit)
        failures.push(`size=${size}: retry completionMs=${retry.completionMs} > ${completionLimit}`)
      const perf = retry.perf
      if (perf) {
        if (perf.longTaskCount > 0)
          failures.push(`size=${size}: retry longTaskCount=${perf.longTaskCount} (total=${perf.longTaskTotalMs}ms)`)
        if (perf.jankFramesOver50Ms > 0)
          failures.push(`size=${size}: retry jankFramesOver50Ms=${perf.jankFramesOver50Ms}`)
        if (perf.idbRows > 20_000)
          failures.push(`size=${size}: retry idbRows=${perf.idbRows} > 20000`)
      }
    }
    const micro = result.storeMicro?.operations
    if (micro) {
      const checks = [
        ['getCountsAll', 100],
        ['getRecentMatched', 100],
        ['queryAuditMatchedPage', size + 500],
        ['listPendingBindings', 1000],
      ]
      for (const [name, limit] of checks) {
        const rows = micro[name]?.idbRowsPerIteration
        if (rows !== undefined && rows > limit)
          failures.push(`size=${size}: storeMicro ${name} idbRowsPerIteration=${rows} > ${limit}`)
      }
    }
  }
  return failures
}

function reportGate(payload) {
  const failures = evaluateGate(payload)
  if (failures.length) {
    console.error(`[bench] gate FAILED (${failures.length}):`)
    for (const failure of failures)
      console.error(`  - ${failure}`)
    process.exitCode = 1
  }
  else {
    console.error('[bench] gate PASSED')
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  let payload
  if (args.check) {
    payload = JSON.parse(readFileSync(resolve(args.check), 'utf8'))
  }
  else {
    const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const results = []
    try {
      for (const size of args.sizes) {
        const startedAt = Date.now()
        const result = await runUiScenario(browser, args, size)
        result.wallMs = Date.now() - startedAt
        results.push(result)
        console.error(`[bench] size=${size} done in ${result.wallMs}ms${result.error ? ` ERROR=${result.error.split('\n')[0]}` : ''}`)
      }
    }
    finally {
      await browser.close()
    }
    payload = { url: args.url, mode: args.mode, failed: args.failed, pending: args.pending, results }
  }
  const text = JSON.stringify(payload, null, 2)
  if (args.output) {
    mkdirSync(dirname(resolve(args.output)), { recursive: true })
    writeFileSync(args.output, text)
    console.error(`[bench] wrote ${args.output}`)
  }
  if (args.gate)
    reportGate(payload)
  console.log(text)
}

await main()
