import type { BrowserContext, Worker } from 'playwright'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { CDN_HOST } from '@115master/shared/cdn'
import { unzipSync, zipSync } from 'fflate'

const version = '1.5.2'
const archiveName = `scriptcat-v${version}-chrome.zip`
const archiveUrl = `https://github.com/scriptscat/scriptcat/releases/download/v${version}/${archiveName}`
const archiveSha256 = '72615ddc91aae40d9e4d36b44cf3ae27c69e94a3db81e44857eaa2f168748390'

declare const chrome: { userScripts: { getScripts: () => Promise<{ id: string }[]> } }

export class InvalidUserScriptError extends Error {}

function matchesRelease(archive: Uint8Array): boolean {
  return createHash('sha256').update(archive).digest('hex') === archiveSha256
}

function cacheFile(name: string): string {
  const cacheHome = process.env.XDG_CACHE_HOME
  return join(cacheHome && isAbsolute(cacheHome) ? cacheHome : join(homedir(), '.cache'), '115master-playwright', name)
}

async function saveCache(path: string, content: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const staging = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(staging, content, { flag: 'wx', mode: 0o600 })
    await rename(staging, path)
  }
  finally {
    await rm(staging, { force: true })
  }
}

async function releaseArchive(signal: AbortSignal): Promise<Uint8Array> {
  const path = cacheFile(archiveName)
  const cached = await readFile(path).catch(() => undefined)
  if (cached && matchesRelease(cached))
    return cached

  const response = await fetch(archiveUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]) })
  if (!response.ok)
    throw new Error('Could not download the ScriptCat release')
  const archive = new Uint8Array(await response.arrayBuffer())
  if (!matchesRelease(archive))
    throw new Error('Unexpected ScriptCat release checksum')

  await saveCache(path, archive)
  return archive
}

async function loadDependency(url: string, signal: AbortSignal): Promise<Buffer> {
  const path = cacheFile(`require-${createHash('sha256').update(url).digest('hex')}.js`)
  const cached = await readFile(path).catch(() => undefined)
  const address = new URL(url)
  const expected = address.hash
  address.hash = ''
  const matches = (body: Buffer) => !expected || expected === `#sha256-${createHash('sha256').update(body).digest('base64')}`
  if (cached?.length && matches(cached))
    return cached

  // eslint-disable-next-line no-restricted-syntax -- 测试预缓存下载器保留 jsDelivr 镜像兜底，避免单节点抖动阻塞验证
  const mirror = address.hostname === CDN_HOST ? 'cdn.jsdelivr.net' : CDN_HOST
  for (const hostname of [address.hostname, mirror]) {
    signal.throwIfAborted()
    address.hostname = hostname
    const response = await fetch(address, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    }).catch(() => undefined)
    if (response?.ok) {
      const body = await response.arrayBuffer().then(value => Buffer.from(value), () => undefined)
      if (body?.length && matches(body) && !body.toString('utf8', 0, 128).trimStart().startsWith('<')) {
        await saveCache(path, body)
        return body
      }
    }
  }
  throw new Error('Could not load a pinned 115Master dependency')
}

export async function prepareUserScript(script: Buffer, signal: AbortSignal): Promise<Buffer> {
  const start = script.indexOf('// ==UserScript==')
  const end = script.indexOf('// ==/UserScript==', start)
  if (start < 0 || end <= start)
    throw new InvalidUserScriptError('Missing userscript metadata')
  const header = script.subarray(0, end).toString('utf8')
  const requireLine = /^([ \t]*\/\/[ \t]*@require[ \t]+)(https:\/\/(?:cdn|fastly)\.jsdelivr\.net\/(\S+))([ \t]*\r?)$/gm
  const npm = /^npm\/(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:-[\w.-]+)?\/[\w%./-]+(?:#\S*)?$/
  const vendor = /^gh\/cbingb666\/115master@cdn-v\d+\.\d+\.\d+(?:-[\w.-]+)?\/115master\.vendor\.js#sha256-[\w+/]{43}=$/
  const urls = new Set([...header.matchAll(requireLine)]
    .filter(match => npm.test(match[3]!) || vendor.test(match[3]!))
    .map(match => match[2]!))
  const dependencies = new Map<string, string>()
  await Promise.all([...urls].map(async (url) => {
    const content = await loadDependency(url, signal)
    dependencies.set(url, `data:application/javascript;base64,${content.toString('base64')}`)
  }))
  const stagedHeader = header.replace(requireLine, (_line, prefix: string, url: string, _file: string, ending: string) => {
    return `${prefix}${dependencies.get(url) ?? url}${ending}`
  })
  return Buffer.concat([Buffer.from(stagedHeader), script.subarray(end)])
}

export async function extractScriptCat(root: string, signal: AbortSignal): Promise<void> {
  const files = unzipSync(await releaseArchive(signal))
  for (const [name, bytes] of Object.entries(files)) {
    signal.throwIfAborted()
    const path = resolve(root, name)
    if (isAbsolute(name) || !path.startsWith(root + sep))
      throw new Error('Invalid path in the ScriptCat archive')
    if (!name.endsWith('/')) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    }
  }
}

async function until<T>(find: () => T | undefined | false | Promise<T | undefined | false>, timeout: number, signal: AbortSignal): Promise<T> {
  const deadline = Date.now() + timeout
  do {
    signal.throwIfAborted()
    const found = await find()
    if (found)
      return found
    await setTimeout(200, undefined, { signal })
  } while (Date.now() < deadline)
  throw new Error('ScriptCat setup timed out')
}

export async function installScriptCatUserScript(context: BrowserContext, extension: Worker, script: Uint8Array, signal: AbortSignal): Promise<void> {
  const extensionId = new URL(extension.url()).hostname
  const extensionUrl = `chrome-extension://${extensionId}/`
  const settings = await context.newPage()
  try {
    await settings.goto('chrome://extensions/', { timeout: 12_000 })
    const developerMode = settings.getByRole('button', { name: 'Developer mode', exact: true })
    await developerMode.waitFor({ timeout: 9_000 })
    if (await developerMode.getAttribute('aria-pressed') !== 'true')
      await developerMode.press('Space', { timeout: 5_000 })
    await settings.goto(`chrome://extensions/?id=${extensionId}`, { timeout: 12_000 })
    for (const name of [/^Allow User Scripts/i, /^Allow in Incognito/i]) {
      const toggle = settings.getByRole('button', { name })
      await toggle.waitFor({ timeout: 9_000 })
      if (await toggle.getAttribute('aria-pressed') !== 'true')
        await toggle.press('Space', { timeout: 5_000 })
      if (await toggle.getAttribute('aria-pressed') !== 'true')
        throw new Error('Could not enable a required ScriptCat permission')
    }
  }
  finally {
    await settings.close()
  }

  const managerPath = `${extensionUrl}src/options.html`
  const manager = context.pages().find(page => page.url().startsWith(managerPath)) ?? await context.newPage()
  try {
    await manager.goto(`${managerPath}#/tools`, { timeout: 12_000 })
    await manager.bringToFront()
    const later = manager.getByRole('button', { name: 'Maybe later', exact: true })
    const importTool = manager.getByTestId('tools_import')
    await later.or(importTool).first().waitFor({ timeout: 12_000 })
    if (await later.isVisible())
      await later.press('Enter', { timeout: 5_000 })

    const [picker] = await Promise.all([
      manager.waitForEvent('filechooser', { timeout: 12_000 }),
      importTool.press('Enter', { timeout: 12_000 }),
    ])
    const zip = zipSync({ '115master.user.js': script })
    await picker.setFiles({ name: '115master.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) })
    const importPath = `${extensionUrl}src/import.html`
    const installer = await until(() => context.pages().find(page => page.url().startsWith(importPath)), 15_000, signal)
    await installer.bringToFront()
    const registeredIds = () => {
      /** Chromium can reload an extension when its incognito access changes. */
      const worker = context.serviceWorkers().find(worker => worker.url().startsWith(extensionUrl))
      return worker?.evaluate(async () => (await chrome.userScripts.getScripts()).map(script => script.id)).catch(() => undefined)
    }
    const beforeImport = new Set(await until(registeredIds, 10_000, signal))
    await installer.getByRole('button', { name: 'Import Selected (1)', exact: true }).press('Enter', { timeout: 15_000 })
    await until(async () => (await registeredIds())?.some(id => !beforeImport.has(id)), 45_000, signal)
  }
  finally {
    await manager.close()
  }
}
