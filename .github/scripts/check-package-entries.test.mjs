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
