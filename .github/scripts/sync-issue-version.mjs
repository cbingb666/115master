import { readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { getStaticYAMLValue, parseYAML } from 'yaml-eslint-parser'

const template = '.github/ISSUE_TEMPLATE/bug_report.yml'
const releaseVersion = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/

function property(mapping, key) {
  return mapping?.pairs?.find(pair => pair.key?.value === key)?.value
}

export function updateIssueVersion(source, version) {
  if (!releaseVersion.test(version))
    throw new Error('Expected a release version in X.Y.Z format')

  const documents = parseYAML(source).body
  const body = property(documents[0]?.content, 'body')
  const fields = body?.entries?.filter(item => property(item, 'id')?.value === 'script-version')
  if (documents.length !== 1 || fields?.length !== 1)
    throw new Error('Expected exactly one script-version field')

  const [field] = fields
  const { type, attributes, validations } = getStaticYAMLValue(field)
  const options = property(property(field, 'attributes'), 'options')
  if (type !== 'dropdown' || !attributes?.label || validations?.required !== true || options?.type !== 'YAMLSequence'
    || options.style !== 'block' || 'default' in attributes || ('multiple' in attributes && attributes.multiple !== false)) {
    throw new Error('Expected a required script-version dropdown with no default')
  }

  const choices = attributes.options
  if (choices.length < 2 || choices.some(value => typeof value !== 'string') || !choices.at(-1).startsWith('测试版或自编译版'))
    throw new Error('Expected script-version releases followed by the test build option')

  const tags = choices.slice(0, -1).map(option => option.replace(/（预发布）$/, ''))
  if (new Set(tags).size !== tags.length || tags.some(tag => !tag.startsWith('v') || !releaseVersion.test(tag.slice(1))))
    throw new Error('Expected unique vX.Y.Z releases in script-version')

  const tag = `v${version}`
  if (choices[0] === tag)
    return source
  if (tags.includes(tag) || tag.localeCompare(tags[0], 'en', { numeric: true }) <= 0)
    throw new Error(`Release version ${tag} must be newer than ${tags[0]}`)

  const start = options.range[0]
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const indent = ' '.repeat(options.loc.start.column)
  return `${source.slice(0, start)}- ${tag}${newline}${indent}${source.slice(start)}`
}

if (import.meta.main) {
  try {
    const version = process.argv[2]
    const source = readFileSync(template, 'utf8')
    const updated = updateIssueVersion(source, version)
    if (updated !== source)
      writeFileSync(template, updated)
    const saved = readFileSync(template, 'utf8')
    if (saved !== updated || updateIssueVersion(saved, version) !== saved)
      throw new Error('Could not verify saved script-version options')
  }
  catch (error) {
    console.error(`::error::${template}: ${error.message}`)
    process.exitCode = 1
  }
}
