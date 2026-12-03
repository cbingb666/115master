import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { argv, cwd, exit } from 'node:process'
import { pathToFileURL } from 'node:url'

const PLACEHOLDER_PATTERN = /\{\{[\s\S]*?\}\}/

export function getReleaseNotesPath(version) {
  return `apps/monkey/release-notes/v${version}.md`
}

export function readReleaseNotes({ version, previousVersion, rootDir = cwd() }) {
  const normalizedVersion = version?.trim()
  if (!normalizedVersion)
    throw new Error('Missing release version. Usage: node extract-release-notes.mjs <version> [previousVersion]')

  const normalizedPrevious = previousVersion?.trim()
  if (normalizedPrevious && normalizedPrevious === normalizedVersion) {
    throw new Error(
      `@115master/monkey version did not change (still ${normalizedVersion}). Add a changeset for @115master/monkey before releasing.`,
    )
  }

  const relativePath = getReleaseNotesPath(normalizedVersion)
  const filePath = resolve(rootDir, relativePath)

  if (!existsSync(filePath)) {
    throw new Error(
      `Missing user release notes file: ${relativePath}. Copy docs/development/release-notes-template.md and fill it in before releasing.`,
    )
  }

  const content = readFileSync(filePath, 'utf-8').trim()
  if (!content)
    throw new Error(`User release notes file is empty: ${relativePath}.`)

  const placeholder = content.match(PLACEHOLDER_PATTERN)
  if (placeholder) {
    throw new Error(
      `User release notes file still contains template placeholders (${placeholder[0]}): ${relativePath}. Replace all placeholders before releasing.`,
    )
  }

  return content
}

const isEntry = argv[1] && import.meta.url === pathToFileURL(resolve(argv[1])).href

if (isEntry) {
  try {
    const notes = readReleaseNotes({
      version: argv[2],
      previousVersion: argv[3],
    })
    console.log(notes)
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`::error::${message}`)
    exit(1)
  }
}
