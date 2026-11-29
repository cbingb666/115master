import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = new URL('../../', import.meta.url)
const boundaries = {
  'player-session': [],
  'player-drivers': ['player-session'],
  'player-features': ['player-session'],
  'player-ui': ['player-session', 'player-drivers', 'player-features'],
}

function checkImport(source, specifier, allowed) {
  const importsMonkey = specifier.startsWith('@/')
    || specifier === '$'
    || specifier.startsWith('@115master/monkey')
    || specifier.startsWith('vite-plugin-monkey')
  assert(!importsMonkey, `${source} imports the Monkey application: ${specifier}`)

  const playerPackage = /^@115master\/(player-[^/]+)/.exec(specifier)?.[1]
  if (playerPackage)
    assert(allowed.includes(playerPackage), `${source} imports a player layer outside its dependencies: ${specifier}`)
}

for (const [name, allowed] of Object.entries(boundaries)) {
  const pkg = new URL(`packages/${name}/`, root)
  const manifestPath = fileURLToPath(new URL('package.json', pkg))
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  for (const section of ['dependencies', 'peerDependencies', 'devDependencies']) {
    for (const specifier of Object.keys(manifest[section] ?? {}))
      checkImport(name, specifier, allowed)
  }

  const src = new URL('src/', pkg)
  const srcPath = fileURLToPath(src)
  const files = await readdir(srcPath, { recursive: true })
  for (const file of files.filter(path => /\.tsx?$/.test(path))) {
    const fileUrl = new URL(file, src)
    const source = ts.createSourceFile(file, await readFile(fileUrl, 'utf8'), ts.ScriptTarget.Latest, true)
    const directory = fileURLToPath(new URL('.', fileUrl))
    function visit(node) {
      let specifier
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        specifier = node.moduleSpecifier
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        specifier = node.arguments[0]

      if (specifier && ts.isStringLiteral(specifier)) {
        const value = specifier.text
        checkImport(file, value, allowed)
        if (value.startsWith('.')) {
          const target = resolve(directory, value)
          assert(target === manifestPath || !relative(srcPath, target).startsWith('..'), `${file} reaches outside the package source: ${value}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}
