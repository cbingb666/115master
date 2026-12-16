import { readFileSync } from 'node:fs'
import process from 'node:process'
import { parseEnv } from 'node:util'

export function readLocalEnv(names) {
  let local = {}
  if (names.some(name => process.env[name] === undefined)) {
    try {
      local = parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8'))
    }
    catch (error) {
      if (error.code !== 'ENOENT')
        return {}
    }
  }
  return Object.fromEntries(names.map(name => [name, (process.env[name] ?? local[name])?.trim()]))
}
