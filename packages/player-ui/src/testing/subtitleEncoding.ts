import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import cases from './encoding/cases.json'

const fixtureDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'encoding')

export const subtitleEncodingFixtures = cases.map(sample => ({
  ...sample,
  bytes: Uint8Array.from(readFileSync(resolve(fixtureDirectory, sample.file))),
}))
