/// <reference lib="dom" />
// @vitest-environment jsdom

import type ASS from 'assjs'
import type { MP4 } from 'xgplayer-mp4/es/mp4/index.js'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { CDN_BASE_URL } from '@115master/shared/cdn'
import { build } from 'vite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import * as realZod from 'zod'
import PKG from '../../package.json' with { type: 'json' }
import { parseRequires, resolveRequireScript } from '../verify-cdn-bundle.ts'

const context = createContext()
const modules: string[] = []
let outDir: string
let vendorBytes: Uint8Array
let userJsSource: string
let vendor: { ass: typeof ASS, mp4: { MP4: typeof MP4 }, zod: typeof realZod }

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), '115master-cdn-'))
  vi.stubEnv('NODE_ENV', 'production')
  try {
    await build({
      mode: 'cdn',
      logLevel: 'silent',
      build: { outDir },
      plugins: [{
        name: 'test:userscript-modules',
        generateBundle() {
          modules.push(...this.getModuleIds())
        },
      }],
    })
  }
  finally {
    vi.unstubAllEnvs()
  }
  vendorBytes = await readFile(join(outDir, '115master.vendor.js'))
  userJsSource = await readFile(join(outDir, '115master.user.js'), 'utf8')
  // @require 可在 DOM 就绪之前执行。ASS 在创建渲染器之前无需访问 DOM。
  vendor = runInContext(`${new TextDecoder().decode(vendorBytes)}\nMasterVendor`, context)
}, 60_000)

afterAll(async () => {
  if (outDir)
    await rm(outDir, { recursive: true, force: true })
})

it('keeps CDN dependencies out of the installed userscript', () => {
  expect(modules.some(id => id.endsWith('/src/main.ts'))).toBe(true)
  expect(modules.filter(id => /\/node_modules\/(?:xgplayer[^/]*|zod|assjs|chardet)\//.test(id))).toEqual([])
})

it('emits a single versioned and integrity-checked vendor requirement', async () => {
  const files = await readdir(outDir)
  expect(files.sort()).toEqual(['115master.meta.js', '115master.user.js', '115master.vendor.js'])

  const sha256 = createHash('sha256').update(vendorBytes).digest('base64')
  const url = `${CDN_BASE_URL}/gh/cbingb666/115master@cdn-v${PKG.version}/115master.vendor.js#sha256-${sha256}`
  for (const fileName of ['115master.meta.js', '115master.user.js']) {
    const metadata = (await readFile(join(outDir, fileName), 'utf8')).split('// ==/UserScript==')[0]!
    const requires = Array.from(metadata.matchAll(/^\/\/ @require\s+(\S+)$/gm), match => match[1])
    expect(requires.filter(value => value?.includes('115master.vendor.js'))).toEqual([url])
  }
})

it('validates and transforms Drive 115 responses with the bundled Zod API', () => {
  const expectedKeys = Object.keys(realZod).sort()
  const actualKeys = Object.keys(vendor.zod).sort()
  expect(actualKeys).toEqual(expectedKeys)

  const { z } = vendor.zod
  expect(Object.keys(z).sort()).toEqual(Object.keys(realZod.z).sort())

  const schema = z.object({
    state: z.boolean(),
    labels: z.array(z.unknown()),
    type: z.union([z.literal('0'), z.literal(1)]),
    fileId: z.union([z.string().regex(/^\d+$/), z.int().nonnegative()]).transform(String),
    publishedAt: z.iso.datetime(),
    score: z.union([z.number(), z.string()]).transform((input, ctx) => {
      const score = Number(input)
      if (Number.isInteger(score))
        return score
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '评分必须为整数' })
      return z.NEVER
    }),
  })
  const raw = {
    state: true,
    labels: [],
    type: '0',
    fileId: 123456,
    publishedAt: '2026-12-19T00:00:00Z',
    score: '5',
  }
  expect(schema.parse(raw)).toEqual({ ...raw, fileId: '123456', score: 5 })
  expect(schema.safeParse({ ...raw, score: 'invalid' }).success).toBe(false)
})

it('resolves every external SystemJS binding across all CDN userscript chunks without missing symbols', () => {
  const requires = parseRequires(userJsSource)
  expect(requires.length).toBeGreaterThan(1)

  const sandbox: Record<string, unknown> = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise,
    URL,
    Blob,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    ArrayBuffer,
    navigator: { userAgent: 'Mozilla/5.0' },
    location: { href: 'https://115.com/storage', protocol: 'https:' },
    document: {
      createElement: () => ({ style: {}, getContext: () => null }),
      documentElement: { style: {} },
      head: { appendChild: () => {} },
      addEventListener: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    performance: { now: () => 0 },
    crypto: globalThis.crypto,
  }
  sandbox.window = sandbox
  sandbox.self = sandbox
  sandbox.globalThis = sandbox
  const vmContext = createContext(sandbox)

  for (const requireUrl of requires)
    runInContext(resolveRequireScript(requireUrl, vendorBytes), vmContext)

  const lines = userJsSource.split('\n')
  const firstSetIndex = lines.findIndex(line => line.startsWith('System.set('))
  const importIndex = lines.findIndex(line => line.startsWith('System.import('))
  expect(firstSetIndex).toBeGreaterThan(0)
  expect(importIndex).toBeGreaterThan(firstSetIndex)

  const systemModules = new Map<string, object>()
  const chunks: Array<{
    id: string
    deps: string[]
    declare: (exports: () => void, meta: object) => { setters?: Array<((mod: object) => void) | null> }
  }> = []

  sandbox.System = {
    set(name: string, mod: object) {
      systemModules.set(name, mod)
    },
    register(id: string, deps: string[], declare: (exports: () => void, meta: object) => { setters?: Array<((mod: object) => void) | null> }) {
      chunks.push({ id, deps, declare })
    },
    import() {},
  }

  runInContext(lines.slice(firstSetIndex, importIndex).join('\n'), vmContext)
  expect(chunks.length).toBeGreaterThan(0)

  const missingBindings: string[] = []
  for (const chunk of chunks) {
    const declaration = chunk.declare(() => {}, { import: () => Promise.resolve({}), meta: { url: '' } })
    const setters = declaration.setters ?? []
    for (let index = 0; index < chunk.deps.length; index++) {
      const dep = chunk.deps[index]!
      if (dep.startsWith('./'))
        continue
      const externalMod = systemModules.get(`user:${dep}`)
      if (!externalMod) {
        missingBindings.push(`${chunk.id} -> ${dep}: <module missing>`)
        continue
      }
      const setter = setters[index]
      if (!setter)
        continue
      const proxy = new Proxy(externalMod, {
        get(target, prop, receiver) {
          if (typeof prop === 'string') {
            const value: unknown = Reflect.get(target, prop, receiver)
            if (value === undefined && !(prop in target))
              missingBindings.push(`${chunk.id} -> ${dep}.${prop}`)
            return value
          }
          return Reflect.get(target, prop, receiver)
        },
      })
      setter(proxy)
    }
  }

  expect(missingBindings).toEqual([])
})

it('loads distant MP4 tracks in separate requests with the bundled patch', async () => {
  Object.assign(context, { window, document })
  const mp4 = new vendor.mp4.MP4({ media: document.createElement('video'), softDecode: true })
  try {
    const loader = mp4._loader as unknown as {
      videoSegments: object[]
      audioSegments: object[]
      _loader: { load: (url: string, options: { range: [number, number] }) => Promise<object> }
      loadNextSegment: () => Promise<{ audioDataStart?: number }>
    }
    const video = [100, 199] as const
    const audio = [8_000_000, 8_000_049] as const
    const segment = { index: 0, startTime: 0, endTime: 5, frames: [{ index: 0 }] }
    loader.videoSegments = [{ ...segment, range: video }]
    loader.audioSegments = [{ ...segment, range: audio }]
    const load = vi.spyOn(loader._loader, 'load')
      .mockImplementation(async (_, options) => ({ data: Uint8Array.of(1), options, state: true }))

    const result = await loader.loadNextSegment()
    expect(load.mock.calls.map(([, options]) => options.range)).toEqual([video, audio])
    expect(result.audioDataStart).toBe(audio[0])
  }
  finally {
    await mp4.destroy()
  }
})

it('escapes the ASS font family when rendering a subtitle', () => {
  const escape = vi.fn(() => 'EscapedDemo')
  const CSS = { escape }
  const assWindow = { CSS }
  Object.assign(context, {
    window: assWindow,
    document,
    navigator,
    CSS,
    TextMetrics: class {},
    ResizeObserver: class { observe() {} unobserve() {} },
    requestAnimationFrame,
    cancelAnimationFrame,
  })
  const content = `[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DemoFont,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,示例字幕
`
  const host = document.createElement('div')
  const video = document.createElement('video')
  host.append(video)
  const { ass: AssRenderer } = vendor
  const renderer = new AssRenderer(content, video, { container: host })
  try {
    video.currentTime = 1
    video.dispatchEvent(new Event('seeking'))
    expect(escape).toHaveBeenCalledWith('DemoFont')
    expect(host.querySelector<HTMLElement>('[data-text="示例字幕"]')?.style.fontFamily).toContain('EscapedDemo')
  }
  finally {
    renderer.destroy()
  }
})
