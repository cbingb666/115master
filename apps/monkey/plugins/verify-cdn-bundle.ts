import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { CDN_BASE_URL } from '@115master/shared/cdn'
import { chromium } from 'playwright'

const monkeyDir = resolve(import.meta.dirname, '..')
const defaultDistDir = resolve(monkeyDir, 'dist/cdn')
const npmPrefix = `${CDN_BASE_URL}/npm/`
const vendorPrefix = `${CDN_BASE_URL}/gh/cbingb666/115master@cdn-v`

export function parseRequires(scriptText: string): string[] {
  const header = scriptText.split('// ==/UserScript==')[0] ?? ''
  return Array.from(header.matchAll(/^\/\/ @require\s+(\S+)$/gm), match => match[1]!)
}

function sha256Base64(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('base64')
}

export function resolveRequireScript(requireUrl: string, vendorBytes: Uint8Array): string {
  if (requireUrl.startsWith('data:application/javascript,'))
    return decodeURIComponent(requireUrl.slice('data:application/javascript,'.length))

  const [urlWithoutHash = '', hash = ''] = requireUrl.split('#')
  assert.match(hash, /^sha256-[A-Z0-9+/]{43}=$/i, `@require 缺少合法 SHA-256 校验: ${requireUrl}`)
  const expectedDigest = hash.slice('sha256-'.length)

  if (urlWithoutHash.startsWith(vendorPrefix) && urlWithoutHash.endsWith('/115master.vendor.js')) {
    assert.equal(sha256Base64(vendorBytes), expectedDigest, `vendor SHA-256 不匹配: ${requireUrl}`)
    return new TextDecoder().decode(vendorBytes)
  }

  if (urlWithoutHash.startsWith(npmPrefix)) {
    const spec = urlWithoutHash.slice(npmPrefix.length)
    const match = /^((?:@[^/]+\/)?[^/@]+)@([^/]+)\/(.+)$/.exec(spec)
    assert(match, `无法解析 npm @require 地址: ${requireUrl}`)
    const [, pkg, version, filePath] = match
    const pkgJson = JSON.parse(readFileSync(resolve(monkeyDir, 'node_modules', pkg!, 'package.json'), 'utf8')) as { version: string }
    assert.equal(pkgJson.version, version, `@require 版本与本地依赖不一致: ${pkg}@${version} vs ${pkgJson.version}`)
    const bytes = readFileSync(resolve(monkeyDir, 'node_modules', pkg!, filePath!))
    assert.equal(sha256Base64(bytes), expectedDigest, `@require SHA-256 不匹配: ${requireUrl}`)
    return bytes.toString('utf8')
  }

  assert.fail(`存在未受控的 @require 地址: ${requireUrl}`)
}

async function main() {
  const distDir = process.argv[2] ? resolve(process.argv[2]) : defaultDistDir
  const userJs = readFileSync(resolve(distDir, '115master.user.js'), 'utf8')
  const metaJs = readFileSync(resolve(distDir, '115master.meta.js'), 'utf8')
  const vendorBytes = readFileSync(resolve(distDir, '115master.vendor.js'))
  const userRequires = parseRequires(userJs)
  const metaRequires = parseRequires(metaJs)
  assert.deepEqual(userRequires, metaRequires, 'user.js 与 meta.js 的 @require 列表不一致')
  assert(userRequires.some(url => url.includes('115master.vendor.js')), 'build:cdn 产物缺少 115master.vendor.js @require')

  const requireScripts = userRequires.map(url => ({
    url,
    content: resolveRequireScript(url, vendorBytes),
  }))

  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(String(error.stack || error)))

    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('https://115.com/')) {
        return route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><head><title>115</title></head><body><div id="app"></div></body></html>',
        })
      }
      return route.abort()
    })

    await page.goto('https://115.com/storage')
    await page.evaluate(() => {
      const win = globalThis as Record<string, unknown>
      const doc = win.document as {
        createElement: (tag: string) => { textContent: string }
        head: { appendChild: (node: unknown) => void }
      }
      win.unsafeWindow = win
      win.GM_info = { script: { version: '0.0.0-verify', name: '115Master' } }
      win.GM_getValue = (_key: string, defaultValue: unknown) => defaultValue
      win.GM_setValue = () => {}
      win.GM_deleteValue = () => {}
      win.GM_listValues = () => []
      win.GM_addStyle = (css: string) => {
        const style = doc.createElement('style')
        style.textContent = css
        doc.head.appendChild(style)
        return style
      }
      win.GM_registerMenuCommand = () => 0
      win.GM_unregisterMenuCommand = () => {}
      win.GM_xmlhttpRequest = () => ({ abort() {} })
      win.GM_openInTab = () => ({ close() {} })
      win.GM_addValueChangeListener = () => 0
      win.GM_removeValueChangeListener = () => {}
      win.GM_cookie = { list: () => {}, set: () => {}, delete: () => {} }
      win.GM_download = () => {}
      win.GM_setClipboard = () => {}
      win.GM_notification = () => {}
      win.GM_getResourceURL = () => ''
      win.GM_getResourceText = () => ''
    })

    for (const { content } of requireScripts)
      await page.addScriptTag({ content })

    await page.addScriptTag({ content: userJs })

    const summary = await page.evaluate(async () => {
      const win = globalThis as {
        System?: {
          import: (id: string, parent?: string) => Promise<unknown>
          registerRegistry?: Record<string, unknown>
        }
        MasterVendor?: {
          ass?: unknown
          mp4?: { MP4?: { isSupported?: unknown } }
          zod?: {
            z?: {
              int: () => { nonnegative: () => { parse: (v: unknown) => number } }
              iso: { datetime: () => { parse: (v: unknown) => string } }
            }
          }
        }
      }
      const system = win.System
      if (!system)
        throw new Error('SystemJS 未初始化')

      await system.import('./___monkey.entry.js', './')

      const chunkIds = Object.keys(system.registerRegistry ?? {})
        .filter(id => id.endsWith('.js'))
        .sort()

      for (const chunkId of chunkIds)
        await system.import(chunkId, './')

      const vendor = win.MasterVendor
      if (!vendor?.zod?.z)
        throw new Error('MasterVendor.zod.z 缺失')

      const parsedInt = vendor.zod.z.int().nonnegative().parse(42)
      const parsedIso = vendor.zod.z.iso.datetime().parse('2026-12-19T00:00:00Z')
      return {
        chunkCount: chunkIds.length,
        parsedInt,
        parsedIso,
        hasMp4: typeof vendor.mp4?.MP4?.isSupported === 'function',
        hasAss: typeof vendor.ass === 'function',
      }
    })

    assert.equal(errors.length, 0, `build:cdn 产物启动或加载模块时出现未捕获异常:\n${errors.join('\n\n')}`)
    assert(summary.chunkCount > 0, '未检测到已注册的 SystemJS 模块')
    assert.equal(summary.parsedInt, 42)
    assert.equal(summary.parsedIso, '2026-12-19T00:00:00Z')
    assert.equal(summary.hasMp4, true)
    assert.equal(summary.hasAss, true)
    console.log(JSON.stringify({ ok: true, requires: requireScripts.length, ...summary }))
  }
  finally {
    await browser.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
