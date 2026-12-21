import type { LinearModel } from '../src/index.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { chromium } from 'playwright'
import { createClassifier } from '../src/index.ts'
import { encoder } from './encoder.ts'
import { fixture } from './fixture.ts'
import { readPages } from './pages.ts'

async function bench() {
  const run = readFileSync('.local/synthetic', 'utf8')
  assert.match(run, /^\.local\/run-\w+$/)
  assert.equal(JSON.parse(readFileSync(`${run}/report.json`, 'utf8')).synthetic, true)
  const files = readPages(JSON.stringify(fixture())).rows.slice(0, 100).map(({ name, size }) => ({ name, size }))
  const retvec = await encoder()
  const profile = process.argv.includes('--profile')
  const browser = await chromium.launch()
  const origin = 'http://127.0.0.1'
  try {
    console.log({ browser: browser.version(), files: files.length })
    for (let iteration = 0; iteration < (profile ? 1 : 5); iteration++) {
      for (const kind of ['grams', 'combined']) {
        const head = `${run}/${kind}-linear.json`
        const model: LinearModel = JSON.parse(readFileSync(head, 'utf8'))
        const expected = createClassifier(model, retvec.embed)(files)
        const assets = new Map([
          ['/src/index.js', 'dist/index.js'],
          ['/src/retvec.js', 'dist/retvec.js'],
          ['/linear.json', head],
          ['/tf.js', 'node_modules/@tensorflow/tfjs/dist/tf.min.js'],
          ['/model.json', '.local/model.json'],
          ['/weights.bin', '.local/group1-shard1of1.bin'],
        ])
        const context = await browser.newContext({ serviceWorkers: 'block' })
        let errors = 0
        let bytes = 0
        await context.route('**/*', (route) => {
          const url = new URL(route.request().url())
          if (url.origin === origin && url.pathname === '/')
            return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
          const path = assets.get(url.pathname)
          if (url.origin !== origin || !path) {
            errors++
            return route.abort()
          }
          const body = readFileSync(path)
          bytes += body.length
          return route.fulfill({ contentType: path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream', body })
        })
        const page = await context.newPage()
        page.on('pageerror', () => errors++)
        await page.goto(origin)
        const session = await context.newCDPSession(page)
        if (profile) {
          await session.send('Profiler.enable')
          await session.send('Profiler.start')
        }
        const result = await page.evaluate(async ({ files, profile }) => {
          const start = performance.now()
          const api: typeof import('../src/index.ts') = await import('../src/index.js')
          const model: LinearModel = await (await fetch('/linear.json')).json()
          let encoder
          if (model.kind === 'combined') {
            const script = document.createElement('script')
            script.src = '/tf.js'
            await new Promise<void>((resolve, reject) => {
              script.onload = () => resolve()
              script.onerror = reject
              document.head.append(script)
            })
            const tf = (window as Window & typeof globalThis & { tf: typeof import('@tensorflow/tfjs') }).tf
            tf.enableProdMode()
            await tf.setBackend('cpu')
            encoder = await api.loadRetvec(tf, await (await fetch('/model.json')).arrayBuffer(), await (await fetch('/weights.bin')).arrayBuffer())
          }
          const predict = api.createClassifier(model, encoder?.embed)
          const cold = predict(files)
          const coldMs = performance.now() - start
          const warmStart = performance.now()
          const warm = predict(files)
          const warmMs = performance.now() - warmStart
          if (profile) {
            for (let i = 0; i < 30; i++)
              predict(files)
          }
          encoder?.dispose()
          return { cold, warm, coldMs, warmMs }
        }, { files, profile })
        if (profile) {
          const { profile } = await session.send('Profiler.stop')
          console.table(profile.nodes.sort((a, b) => (b.hitCount ?? 0) - (a.hitCount ?? 0)).slice(0, 6).map(n => ({
            name: n.callFrame.functionName,
            url: n.callFrame.url,
            hits: n.hitCount,
          })))
        }
        await context.close()
        assert.equal(result.cold.length, files.length)
        assert.equal(result.warm.length, files.length)
        const maxError = Math.max(...[result.cold, result.warm].flatMap(batch => batch.map((r, i) => Math.abs(r.score - expected[i].score))))
        assert.ok(maxError < 1e-6)
        assert.equal(errors, 0)
        console.log(JSON.stringify({ iteration, kind, bytes, errors, maxError, cold: result.coldMs, warm: result.warmMs }))
      }
    }
  }
  finally {
    retvec.dispose()
    await browser.close()
  }
}

bench()
