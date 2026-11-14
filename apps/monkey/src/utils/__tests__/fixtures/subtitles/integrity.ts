import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import cases from './integrity/cases.json'

const fixtureDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'integrity')

export const subtitleIntegrityFixtures = cases.map(sample => ({
  ...sample,
  bytes: Uint8Array.from(readFileSync(resolve(fixtureDirectory, sample.file))),
}))
