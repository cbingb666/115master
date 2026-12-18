import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assertExactVersion, CDN_BASE_URL, CDN_HOST, EXTERNAL_CDN_ASSETS } from '@115master/shared/cdn'
import { ESLint } from 'eslint'
import { describe, expect, it, vi } from 'vitest'

const monkeyOptions = vi.hoisted(() => [] as Array<{ userscript?: { connect?: string | string[] } }>)

vi.mock('vite-plugin-monkey', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vite-plugin-monkey')>()
  return {
    ...actual,
    default: (options: Parameters<typeof actual.default>[0]) => {
      monkeyOptions.push(options as { userscript?: { connect?: string | string[] } })
      return actual.default(options)
    },
  }
})

const monkeyDir = resolve(import.meta.dirname, '../..')
const repoRoot = resolve(monkeyDir, '../..')

interface PackageManifest {
  name?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

function readWorkspaceManifests(): Array<{ relativePath: string, manifest: PackageManifest }> {
  const manifests: Array<{ relativePath: string, manifest: PackageManifest }> = [
    {
      relativePath: 'package.json',
      manifest: JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as PackageManifest,
    },
  ]

  for (const workspaceDir of ['apps', 'packages']) {
    const baseDir = join(repoRoot, workspaceDir)
    for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
      if (!entry.isDirectory())
        continue
      const manifestPath = join(baseDir, entry.name, 'package.json')
      if (!existsSync(manifestPath))
        continue
      manifests.push({
        relativePath: `${workspaceDir}/${entry.name}/package.json`,
        manifest: JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest,
      })
    }
  }

  return manifests
}

describe('统一 CDN 架构契约', () => {
  it('vite.config.ts userscript.connect 包含 CDN_HOST，且 vite.mock.config.ts CSP 覆盖 CDN 与 MediaPipe 模型源', async () => {
    monkeyOptions.length = 0
    const { default: viteConfig } = await import('../../vite.config.ts')
    if (typeof viteConfig === 'function')
      await viteConfig({ command: 'build', mode: 'production', isSsrBuild: false, isPreview: false })

    const connectList = monkeyOptions.flatMap((option) => {
      const connect = option.userscript?.connect
      return Array.isArray(connect) ? connect : connect ? [connect] : []
    })
    expect(connectList).toContain(CDN_HOST)

    const { default: mockConfig } = await import('../../vite.mock.config.ts')
    const csp = mockConfig.server?.headers?.['Content-Security-Policy']
    expect(typeof csp).toBe('string')
    const directives = new Map(
      String(csp)
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .map((directive) => {
          const [name, ...values] = directive.split(/\s+/)
          return [name!, values]
        }),
    )

    const mediaPipeOrigin = new URL(EXTERNAL_CDN_ASSETS.mediaPipeSkinModel).origin
    expect(directives.get('script-src')).toContain(CDN_BASE_URL)
    expect(directives.get('connect-src')).toContain(CDN_BASE_URL)
    expect(directives.get('connect-src')).toContain(EXTERNAL_CDN_ASSETS.mediaPipeSkinModel)
    expect(directives.get('connect-src')).not.toContain(mediaPipeOrigin)
  })

  it('所有远程 CDN npm 依赖锁定精确版本且仅由单一包声明，不重复出现在 apps/monkey/package.json', () => {
    const manifests = readWorkspaceManifests()
    const cdnPackages = ['@cbingb666/libmedia', '@mediapipe/tasks-vision', 'chardet'] as const

    for (const pkgName of cdnPackages) {
      const declarations: Array<{ relativePath: string, section: string, version: string }> = []

      for (const { relativePath, manifest } of manifests) {
        for (const section of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
          const version = manifest[section]?.[pkgName]
          if (version !== undefined)
            declarations.push({ relativePath, section, version })
        }
      }

      expect(declarations, `${pkgName} 应由单一工作区包声明`).toHaveLength(1)
      expect(declarations[0]!.relativePath).not.toBe('apps/monkey/package.json')
      expect(() => assertExactVersion(declarations[0]!.version, pkgName)).not.toThrow()
    }
  })

  it('已移除遗留的本地 CDN 辅助文件', () => {
    expect(existsSync(join(monkeyDir, 'src/constants/cdn.ts'))).toBe(false)
    expect(existsSync(join(monkeyDir, 'src/utils/cdn.ts'))).toBe(false)
    expect(existsSync(join(monkeyDir, 'src/utils/subtitleDetector.ts'))).toBe(false)
  })

  it('.github/scripts/cdn-vendor.sh 通过 @115master/shared/cdn 生成地址而不硬编码域名', () => {
    const script = readFileSync(join(repoRoot, '.github/scripts/cdn-vendor.sh'), 'utf8')
    expect(script).toContain('packages/shared/dist/cdn/index.js')
    expect(script).toContain('githubCdnUrl')
    expect(script).not.toContain(CDN_HOST)
  })

  it('apps/monkey ESLint 规则在 src/** 下同时拦截 vite-plugin-monkey cdn 与 @115master/player-features 默认字幕解码器', async () => {
    const eslint = new ESLint({
      cwd: monkeyDir,
      overrideConfig: {
        languageOptions: {
          parserOptions: {
            projectService: false,
          },
        },
        rules: {
          'ts/consistent-type-exports': 'off',
        },
      },
    })
    const filePath = join(monkeyDir, 'src/utils/example.ts')

    const [monkeyCdnResult] = await eslint.lintText(
      `import { cdn } from 'vite-plugin-monkey'\nexport const x = cdn\n`,
      { filePath },
    )
    expect(monkeyCdnResult?.fatalErrorCount).toBe(0)
    const monkeyCdnErrors = monkeyCdnResult?.messages.filter(m => m.ruleId === 'no-restricted-imports') ?? []
    expect(monkeyCdnErrors).toHaveLength(1)
    expect(monkeyCdnErrors[0]?.message).toContain('@115master/shared/cdn')

    const [subtitleDecoderResult] = await eslint.lintText(
      `import { decodeSubtitleText } from '@115master/player-features'\nexport const decode = decodeSubtitleText\n`,
      { filePath },
    )
    expect(subtitleDecoderResult?.fatalErrorCount).toBe(0)
    const subtitleDecoderErrors = subtitleDecoderResult?.messages.filter(m => m.ruleId === 'no-restricted-imports') ?? []
    expect(subtitleDecoderErrors).toHaveLength(1)
    expect(subtitleDecoderErrors[0]?.message).toContain('@/utils/encoding')

    const [utf8BlobResult] = await eslint.lintText(
      `import { convertToUtf8Blob } from '@115master/player-features'\nexport const convert = convertToUtf8Blob\n`,
      { filePath },
    )
    expect(utf8BlobResult?.fatalErrorCount).toBe(0)
    const utf8BlobErrors = utf8BlobResult?.messages.filter(m => m.ruleId === 'no-restricted-imports') ?? []
    expect(utf8BlobErrors).toHaveLength(1)
    expect(utf8BlobErrors[0]?.message).toContain('@/utils/encoding')

    const [factoryResult] = await eslint.lintText(
      `import { createSubtitleDecoder } from '@115master/player-features'\nexport const create = createSubtitleDecoder\n`,
      { filePath },
    )
    expect(factoryResult?.fatalErrorCount).toBe(0)
    expect(factoryResult?.messages.filter(m => m.ruleId === 'no-restricted-imports')).toEqual([])
  })
})
