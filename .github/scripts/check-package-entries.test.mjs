import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import ts from 'typescript'

const packages = new URL('../../packages/', import.meta.url)

function domains(path) {
  return readdirSync(new URL(path, packages), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== '__tests__')
    .map(entry => entry.name)
}

function parse(path) {
  return ts.createSourceFile(path, readFileSync(new URL(path, packages), 'utf8'), ts.ScriptTarget.Latest)
}

function collectFiles(dirUrl, matcher) {
  const results = []
  for (const entry of readdirSync(dirUrl, { withFileTypes: true })) {
    const nextUrl = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dirUrl)
    if (entry.isDirectory())
      results.push(...collectFiles(nextUrl, matcher))
    else if (matcher(entry.name))
      results.push(nextUrl)
  }
  return results
}

function collectModuleSpecifiers(sourceFile) {
  const specifiers = []
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
      specifiers.push(node.moduleSpecifier.text)
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0]))
      specifiers.push(node.arguments[0].text)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return specifiers
}

test('movie-code 保持零运行时依赖且源码与产物无非相对路径导入', () => {
  const pkg = JSON.parse(readFileSync(new URL('movie-code/package.json', packages), 'utf8'))
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], 'packages/movie-code/package.json 的 dependencies 必须为空')

  const srcDir = new URL('movie-code/src/', packages)
  const srcFiles = collectFiles(srcDir, name => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts'))
  assert(srcFiles.length > 0, 'packages/movie-code/src 应包含源码文件')
  for (const fileUrl of srcFiles) {
    const source = ts.createSourceFile(fileUrl.pathname, readFileSync(fileUrl, 'utf8'), ts.ScriptTarget.Latest)
    for (const specifier of collectModuleSpecifiers(source))
      assert(specifier.startsWith('.'), `${fileUrl.pathname} 禁止导入非相对路径依赖：${specifier}`)
  }

  const distDir = new URL('movie-code/dist/', packages)
  if (existsSync(distDir)) {
    const distFiles = collectFiles(distDir, name => name.endsWith('.js'))
    assert(distFiles.length > 0, 'packages/movie-code/dist 应包含构建产物')
    for (const fileUrl of distFiles) {
      const source = ts.createSourceFile(fileUrl.pathname, readFileSync(fileUrl, 'utf8'), ts.ScriptTarget.Latest)
      for (const specifier of collectModuleSpecifiers(source))
        assert(specifier.startsWith('.'), `${fileUrl.pathname} 构建产物禁止导入非相对路径依赖：${specifier}`)
    }
  }
})

test('utils 按目录导出命名空间', () => {
  const entries = parse('utils/src/index.ts').statements.map((node) => {
    assert(ts.isExportDeclaration(node) && node.exportClause && ts.isNamespaceExport(node.exportClause), 'utils/src/index.ts 请用 export * as name from "./目录/index.ts" 聚合工具，具名导出放到子目录')
    return node.moduleSpecifier.text
  })
  assert.deepEqual(entries.sort(), domains('utils/src/').map(name => `./${name}/index.ts`).sort())
})

for (const domain of domains('drive115/src/clients/')) {
  const dir = `drive115/src/clients/${domain}/`
  test(`drive115 ${domain} 公开客户端和领域命名空间`, () => {
    const client = parse(`${dir}client.ts`).statements.find(node =>
      ts.isClassDeclaration(node) && node.heritageClauses?.some(clause =>
        clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types[0].expression.text === 'BaseApiClient'))
    assert(client?.name, `${dir}client.ts 的领域客户端应继承 BaseApiClient`)

    const exports = parse(`${dir}index.ts`).statements.filter(ts.isExportDeclaration)
    assert(exports.some(node => node.moduleSpecifier?.text === './client.ts' && !node.isTypeOnly
      && node.exportClause && ts.isNamedExports(node.exportClause)
      && node.exportClause.elements.some(item => !item.isTypeOnly && item.name.text === client.name.text)), `${dir}index.ts 请从 ./client.ts 导出 ${client.name.text}`)

    for (const name of ['Req', 'Res', 'Schema']) {
      const file = `${name.toLowerCase()}.ts`
      if (name === 'Schema' && !existsSync(new URL(dir + file, packages)))
        continue
      assert(exports.some(node => node.moduleSpecifier?.text === `./${file}` && node.exportClause
        && ts.isNamespaceExport(node.exportClause) && node.exportClause.name.text === name), `${dir}index.ts 请将 ./${file} 导出为 ${name} 命名空间`)
    }
  })
}
