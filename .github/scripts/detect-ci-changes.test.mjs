import assert from 'node:assert/strict'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import {
  classifyChangedFiles,
  detectCiChanges,
  fullFallbackOutputs,
  isCdnFile,
  isDocsOnlyFile,
  isFullScopeFile,
  isMonkeyAffectedFile,
  isVideoBeautyFile,
} from './detect-ci-changes.mjs'

test('pure documentation, release notes, changesets, and issue templates fast-path with code=false', () => {
  const docsFiles = [
    'README.md',
    'apps/monkey/README.md',
    'packages/mcp/README.md',
    'CHANGELOG.md',
    'apps/monkey/CHANGELOG.md',
    'docs/development/release-notes.md',
    'docs/integrations/mcp.md',
    '.changeset/cool-fox.md',
    'apps/monkey/release-notes/v2.5.0.md',
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    'CONTRIBUTING.md',
    'AGENTS.md',
    'apps/monkey/AGENTS.md',
    'CLAUDE.md',
  ]

  for (const file of docsFiles)
    assert.equal(isDocsOnlyFile(file), true, `expected docs-only: ${file}`)

  assert.deepEqual(classifyChangedFiles(docsFiles), {
    code: false,
    full_scope: false,
    monkey: false,
    packages: false,
    video_beauty: false,
    cdn: false,
  })
})

test('apps/monkey source change enables monkey without triggering packages, video_beauty, or cdn', () => {
  assert.deepEqual(classifyChangedFiles([
    'apps/monkey/src/pages/recent/RecentPage.tsx',
    'README.md',
  ]), {
    code: true,
    full_scope: false,
    monkey: true,
    packages: false,
    video_beauty: false,
    cdn: false,
  })
})

test('non-monkey packages (mcp / playwright115 / node-runtime) do not trigger monkey preview or monkey tests', () => {
  for (const file of [
    'packages/mcp/src/server.ts',
    'packages/playwright115/src/cli.ts',
    'packages/node-runtime/src/index.ts',
  ]) {
    assert.equal(isMonkeyAffectedFile(file), false, `should not affect monkey: ${file}`)
    assert.deepEqual(classifyChangedFiles([file]), {
      code: true,
      full_scope: false,
      monkey: false,
      packages: true,
      video_beauty: false,
      cdn: false,
    })
  }
})

test('upstream workspace packages trigger both packages and monkey', () => {
  assert.deepEqual(classifyChangedFiles([
    'packages/drive115/src/clients/file/client.ts',
  ]), {
    code: true,
    full_scope: false,
    monkey: true,
    packages: true,
    video_beauty: false,
    cdn: false,
  })
})

test('video_beauty paths accurately trigger video_beauty regression', () => {
  for (const file of [
    'packages/player-features/src/videoColor/engine/index.ts',
    'packages/player-ui/src/components/PlayerViewport.css',
    'packages/player-ui/src/components/PlayerViewport.tsx',
    'apps/monkey/dev/fixtures/video-beauty/regress-color.mjs',
  ]) {
    assert.equal(isVideoBeautyFile(file), true, `expected video_beauty: ${file}`)
  }

  assert.deepEqual(classifyChangedFiles([
    'packages/player-features/src/videoColor/engine/index.ts',
  ]), {
    code: true,
    full_scope: false,
    monkey: true,
    packages: true,
    video_beauty: true,
    cdn: false,
  })
})

test('cdn paths accurately trigger cdn verification', () => {
  for (const file of [
    'apps/monkey/vite.config.ts',
    'apps/monkey/package.json',
    'apps/monkey/plugins/cdn-vendor.ts',
    'packages/shared/src/cdn/index.ts',
    'packages/shared/package.json',
    'patches/assjs@0.1.4.patch',
    '.github/scripts/cdn-vendor.sh',
  ]) {
    assert.equal(isCdnFile(file), true, `expected cdn: ${file}`)
  }

  assert.deepEqual(classifyChangedFiles(['apps/monkey/plugins/cdn-vendor.ts']), {
    code: true,
    full_scope: false,
    monkey: true,
    packages: false,
    video_beauty: false,
    cdn: true,
  })
})

test('root config and lockfile changes safely fall back to full_scope', () => {
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'turbo.json',
    '.oxlintrc.json',
    'eslint.config.js',
    'vitest.shared.ts',
    'packages/tsconfig/base.json',
    'packages/eslint-config/index.js',
    '.github/workflows/blocking-ci.yml',
    '.github/actions/setup/action.yml',
  ]) {
    assert.equal(isFullScopeFile(file), true, `expected full_scope: ${file}`)
  }

  assert.deepEqual(classifyChangedFiles(['pnpm-lock.yaml']), {
    code: true,
    full_scope: true,
    monkey: true,
    packages: true,
    video_beauty: true,
    cdn: true,
  })
})

test('detectCiChanges falls back safely on workflow_dispatch or missing base commit, and computes merge-base otherwise', () => {
  assert.deepEqual(detectCiChanges({ eventName: 'workflow_dispatch', baseSha: 'abc' }), fullFallbackOutputs(''))
  assert.deepEqual(detectCiChanges({ eventName: 'pull_request', baseSha: '' }), fullFallbackOutputs(''))

  const missingBase = detectCiChanges({
    eventName: 'pull_request',
    baseSha: '1111111111111111111111111111111111111111',
    runGit: () => {
      throw new Error('not a valid object name')
    },
  })
  assert.deepEqual(missingBase, fullFallbackOutputs(''))

  const baseSha = '1111111111111111111111111111111111111111'
  const mergeBase = '2222222222222222222222222222222222222222'
  const calls = []
  const result = detectCiChanges({
    eventName: 'pull_request',
    baseSha,
    runGit: (args) => {
      calls.push(args)
      if (args[0] === 'cat-file')
        return ''
      if (args[0] === 'merge-base')
        return `${mergeBase}\n`
      if (args[0] === 'diff')
        return 'apps/monkey/src/main.ts\0docs/README.md\0'
      throw new Error(`unexpected git args: ${args.join(' ')}`)
    },
  })
  assert.deepEqual(result, {
    code: true,
    full_scope: false,
    monkey: true,
    packages: false,
    video_beauty: false,
    cdn: false,
    base_sha: mergeBase,
  })
  assert.deepEqual(calls[2], ['diff', '--name-only', '--no-renames', '-z', mergeBase, 'HEAD'])
})

test('standalone helper or preview pipeline edits alone trigger CI and PR Preview', () => {
  for (const file of [
    'apps/monkey/src/magnetHelper/main.ts',
    'apps/monkey/vite.helper.config.ts',
    '.github/actions/upload-userscripts/action.yml',
    '.github/scripts/userscript-artifacts.mjs',
    '.github/scripts/test-magnet-links.mjs',
    '.github/scripts/test-userscript-builds.mjs',
    '.github/scripts/publish-stable-release.mjs',
    '.github/scripts/publish-preview-release.mjs',
    '.github/workflows/preview-release.yml',
  ]) {
    const scope = classifyChangedFiles([file])
    assert.equal(scope.code, true, file)
    assert.equal(scope.monkey, true, file)
  }
})
