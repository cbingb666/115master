import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { getReleaseNotesPath, readReleaseNotes } from './extract-release-notes.mjs'

const scriptPath = fileURLToPath(new URL('./extract-release-notes.mjs', import.meta.url))

function withTempRepo(fn) {
  const rootDir = mkdtempSync(join(tmpdir(), '115master-release-notes-'))
  try {
    return fn(rootDir)
  }
  finally {
    rmSync(rootDir, { recursive: true, force: true })
  }
}

function writeNotes(rootDir, version, content) {
  const filePath = join(rootDir, getReleaseNotesPath(version))
  mkdirSync(join(rootDir, 'apps/monkey/release-notes'), { recursive: true })
  writeFileSync(filePath, content, 'utf-8')
  return filePath
}

test('reads valid user release notes and trims surrounding blank lines', () => {
  withTempRepo((rootDir) => {
    writeNotes(rootDir, '2.0.0', '\n这是面向用户的 2.0.0 更新说明。\n\n## 新功能\n\n- 新增 115Master Space。\n\n')
    const notes = readReleaseNotes({ version: '2.0.0', previousVersion: '1.13.0', rootDir })
    assert.equal(notes, '这是面向用户的 2.0.0 更新说明。\n\n## 新功能\n\n- 新增 115Master Space。')
  })
})

test('fails when @115master/monkey version did not change', () => {
  withTempRepo((rootDir) => {
    writeNotes(rootDir, '1.13.0', '有效说明')
    assert.throws(
      () => readReleaseNotes({ version: '1.13.0', previousVersion: '1.13.0', rootDir }),
      /did not change.*@115master\/monkey/,
    )
  })
})

test('fails with expected file path when user release notes file is missing', () => {
  withTempRepo((rootDir) => {
    assert.throws(
      () => readReleaseNotes({ version: '2.0.0', previousVersion: '1.13.0', rootDir }),
      /apps\/monkey\/release-notes\/v2\.0\.0\.md/,
    )
  })
})

test('fails with expected file path when user release notes file is blank', () => {
  withTempRepo((rootDir) => {
    writeNotes(rootDir, '2.0.0', '   \n\t\n  ')
    assert.throws(
      () => readReleaseNotes({ version: '2.0.0', previousVersion: '1.13.0', rootDir }),
      /is empty: apps\/monkey\/release-notes\/v2\.0\.0\.md/,
    )
  })
})

test('fails when user release notes file still contains template placeholders', () => {
  withTempRepo((rootDir) => {
    writeNotes(rootDir, '2.0.0', '## 新功能\n\n- {{说清在哪个页面、能做什么。}}\n')
    assert.throws(
      () => readReleaseNotes({ version: '2.0.0', previousVersion: '1.13.0', rootDir }),
      /template placeholders.*apps\/monkey\/release-notes\/v2\.0\.0\.md/,
    )
  })
})

test('CLI outputs release notes on success and exits non-zero on failure', () => {
  withTempRepo((rootDir) => {
    writeNotes(rootDir, '2.0.0', '## 新功能\n\n- 独立网盘界面\n')
    const stdout = execFileSync('node', [scriptPath, '2.0.0', '1.13.0'], {
      cwd: rootDir,
      encoding: 'utf-8',
    })
    assert.equal(stdout.trim(), '## 新功能\n\n- 独立网盘界面')

    assert.throws(
      () => execFileSync('node', [scriptPath, '2.1.0', '2.0.0'], {
        cwd: rootDir,
        encoding: 'utf-8',
        stdio: 'pipe',
      }),
      (error) => {
        assert.equal(error.status, 1)
        assert.match(error.stderr, /::error::.*apps\/monkey\/release-notes\/v2\.1\.0\.md/)
        return true
      },
    )
  })
})
