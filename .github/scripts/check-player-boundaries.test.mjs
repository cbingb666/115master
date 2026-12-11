import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = new URL('../../', import.meta.url)
const boundaries = {
  'ui': [],
  'player-session': [],
  'player-drivers': ['player-session'],
  'player-features': ['player-session'],
  'player-ui': ['player-session', 'player-drivers', 'player-features'],
}

function checkImport(name, source, specifier) {
  const importsMonkey = specifier.startsWith('@/')
    || specifier === '$'
    || specifier.startsWith('@115master/monkey')
    || specifier.startsWith('vite-plugin-monkey')
  assert(!importsMonkey, `${source} imports the Monkey application: ${specifier}`)
  if (name === 'ui')
    assert(!/^@115master\/(?:drive115|subtitle-source)(?:\/|$)/.test(specifier), `${source}: 在 Monkey 中接入 ${specifier}，通过组件属性或事件传递数据`)

  const playerPackage = /^@115master\/(player-[^/]+)/.exec(specifier)?.[1]
  if (playerPackage)
    assert(boundaries[name].includes(playerPackage), `${source} imports a player layer outside its dependencies: ${specifier}`)
}

for (const name of Object.keys(boundaries)) {
  const pkg = new URL(`packages/${name}/`, root)
  const manifestPath = fileURLToPath(new URL('package.json', pkg))
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  for (const section of ['dependencies', 'peerDependencies', 'devDependencies']) {
    for (const specifier of Object.keys(manifest[section] ?? {}))
      checkImport(name, manifestPath, specifier)
  }

  const src = new URL('src/', pkg)
  const srcPath = fileURLToPath(src)
  const files = await readdir(srcPath, { recursive: true })
  for (const file of files.filter(path => /\.[cm]?[jt]sx?$/.test(path))) {
    const fileUrl = new URL(file, src)
    const source = ts.createSourceFile(file, await readFile(fileUrl, 'utf8'), ts.ScriptTarget.Latest, true)
    const directory = fileURLToPath(new URL('.', fileUrl))
    function visit(node) {
      let specifier
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        specifier = node.moduleSpecifier
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        specifier = node.arguments[0]

      if (specifier && ts.isStringLiteralLike(specifier)) {
        const value = specifier.text
        checkImport(name, file, value)
        if (value.startsWith('.')) {
          const target = resolve(directory, value)
          const storybook = name === 'ui' && /\.stories\.tsx?$/.test(file) && target.startsWith(fileURLToPath(new URL('.storybook/', pkg)))
          assert(storybook || target === manifestPath || !relative(srcPath, target).startsWith('..'), `${file} reaches outside the package source: ${value}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}
