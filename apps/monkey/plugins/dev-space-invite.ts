import type { Plugin, UserConfig } from 'vite'
import { resolve } from 'node:path'
import { build } from 'vite'
import { MODERN_115_STORAGE_ROUTE } from '../src/constants/index.ts'

const installerPath = '/__vite-plugin-monkey.install.user.js'
const metadataFooter = /^\/\/ ==\/UserScript==\r?$/m

async function buildSpaceInvite(root: string, config: UserConfig) {
  const result = await build({
    ...config,
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      ...config.build,
      write: false,
      lib: {
        entry: resolve(root, 'src/pages/home/devSpaceInvite.ts'),
        formats: ['iife'],
        name: 'SpaceInvite',
      },
    },
  })

  const [bundle, extraBundle] = Array.isArray(result) ? result : [result]
  if (bundle && !extraBundle && 'output' in bundle) {
    const [entry, extraOutput] = bundle.output
    if (!extraOutput && entry?.type === 'chunk' && !entry.imports.length
      && entry.dynamicImports.every(file => file === entry.fileName)) {
      return entry.code
    }
  }
  throw new Error('The 115Master invite must build as a self-contained script')
}

export function devSpaceInviteInstaller(appConfig: () => UserConfig): Plugin {
  return {
    name: '115master:dev-space-invite',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'GET' || req.url?.split('?', 1)[0] !== installerPath) {
          next()
          return
        }

        try {
          const invite = await buildSpaceInvite(server.config.root, appConfig())
          // Keep vite-plugin-monkey's metadata and loader, using the bundled invite on pages that block the Vite module.
          res.end = new Proxy(res.end, {
            apply(end, response, args: unknown[]) {
              const [source] = args
              const footer = typeof source === 'string' ? metadataFooter.exec(source) : null
              if (typeof source === 'string' && footer) {
                const split = footer.index + footer[0].length
                args[0] = `${source.slice(0, split)}\n\nif (${MODERN_115_STORAGE_ROUTE}.test(window.location.href)) {\n${invite}\n} else {${source.slice(split)}\n}\n`
              }
              return Reflect.apply(end, response, args)
            },
          })
          next()
        }
        catch (error) {
          next(error)
        }
      })
    },
  }
}
