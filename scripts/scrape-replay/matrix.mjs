import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const [destination, base, a, b, c, privateRoot] = process.argv.slice(2)
assert(destination && [base, a, b, c].every(revision => /^[a-f\d]{7,40}$/.test(revision ?? '')), 'Usage: node scripts/scrape-replay/matrix.mjs OUT BASE A B C [PRIVATE_ROOT]')
const repo = fileURLToPath(new URL('../../', import.meta.url))
const runner = fileURLToPath(new URL('./run.mjs', import.meta.url))
const arms = Object.entries({ baseline: [], A: [a], B: [b], C: [c], AB: [a, b], AC: [a, c], BC: [b, c], ABC: [a, b, c] })
const selected = process.env.SCRAPE_REPLAY_ARMS?.split(',') ?? arms.map(([arm]) => arm)
assert(selected.every(arm => arms.some(([name]) => name === arm)), 'Unknown arm')
const output = resolve(destination)
await mkdir(output, { recursive: true, mode: 0o700 })
const sandbox = await mkdtemp(join(output, '.checkout-'))
const checkout = join(sandbox, 'repo')
const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'inherit' })
const command = (bin, args) => execFileSync(bin, args, { cwd: checkout, stdio: 'inherit' })
const buildArgs = ['exec', 'turbo', 'run', 'build', '--filter=@115master/media-library']

async function emittedArmMatches(arm) {
  const markers = [
    ['A', 'movie-source/dist/service/scraperEngine.js', 'checkCandidateEvidence'],
    ['B', 'movie-source/dist/providers/imdb/client.js', 'pickYearFallback'],
    ['C', 'media-library/dist/scheduler.js', 'shapeOverflow'],
  ]
  const states = await Promise.all(markers.map(async ([letter, file, marker]) => {
    const module = await readFile(join(checkout, 'packages', file), 'utf8')
    return module.includes(marker) === arm.includes(letter)
  }))
  return states.every(Boolean)
}

git('worktree', 'add', '--detach', checkout, base)
try {
  command('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'])
  for (let round = 0; round < 6; round++) {
    const treatments = arms.slice(1)
    const turn = round % treatments.length
    const rotated = [...treatments.slice(turn), ...treatments.slice(0, turn)]
    const ordered = round % 2 === 0 ? [arms[0], ...rotated] : [...rotated.reverse(), arms[0]]
    for (const [arm, commits] of ordered.filter(([arm]) => selected.includes(arm))) {
      command('git', ['reset', '--hard', base])
      if (commits.length)
        command('git', ['cherry-pick', '--no-commit', ...commits])
      command('pnpm', buildArgs)
      if (!(await emittedArmMatches(arm))) {
        command('pnpm', ['--filter', '@115master/media-library', '--filter', '@115master/movie-source', 'clean'])
        command('pnpm', [...buildArgs, '--force'])
      }
      assert(await emittedArmMatches(arm), `Compiled modules disagree with ${arm}`)
      const start = performance.now()
      const raw = execFileSync(process.execPath, [runner, checkout, 'all'], { cwd: checkout, encoding: 'utf8' })
      const wallMs = Math.round(performance.now() - start)
      const result = JSON.parse(raw)
      await writeFile(join(output, `${round + 1}-${arm}.json`), JSON.stringify({ ...result, wallMs }, null, 2), { flag: 'wx', mode: 0o600 })
      if (round === 0 && privateRoot) {
        const replay = execFileSync(process.execPath, [runner, checkout, 'all', resolve(privateRoot)], { cwd: checkout, encoding: 'utf8' })
        await writeFile(join(output, `snapshot-${arm}.json`), JSON.stringify(JSON.parse(replay).snapshot, null, 2), { flag: 'wx', mode: 0o600 })
      }
    }
  }
}
finally {
  git('worktree', 'remove', '--force', checkout)
  await rmdir(sandbox)
}
