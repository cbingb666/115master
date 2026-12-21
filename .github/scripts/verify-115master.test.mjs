import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'

test('相对路径启动演示验证时忽略 CDPATH，拒绝非本机地址并分别记录失败', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), '115master-mock-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const scripts = '.agents/skills/verify-115master/scripts'
  cpSync(new URL(`../../${scripts}`, import.meta.url), join(cwd, scripts), { recursive: true })

  for (const scenario of ['browse', 'organize-files']) {
    const result = spawnSync(`${scripts}/verify.sh`, [scenario, 'https://example.invalid'], {
      cwd,
      env: { PATH: process.env.PATH, CDPATH: '.' },
      encoding: 'utf8',
    })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stdout, /回环地址/)
  }

  const output = join(cwd, 'output/playwright')
  const runs = readdirSync(output)
  assert.equal(runs.length, 2)
  for (const run of runs) {
    const [log] = readdirSync(join(output, run))
    assert.match(readFileSync(join(output, run, log), 'utf8'), /回环地址[\s\S]*exit=1\n$/)
  }
})
