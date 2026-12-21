// @vitest-environment jsdom

import type { ScopeStatus } from '@115master/media-index'
import { PopupHost } from '@115master/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import MediaIndexPanel from '../MediaIndexPanel'

function makeStatus(overrides: Partial<ScopeStatus> = {}): ScopeStatus {
  return {
    enabled: false,
    userPaused: false,
    pausing: false,
    blockCode: null,
    active: null,
    foregroundPending: 0,
    latest: null,
    queued: [],
    waitingInputs: 0,
    pauseAdded: 0,
    statuses: { pending: 0, matched: 0, unmatched: 0, ambiguous: 0, blocked: 0, failed: 0 },
    suspect: 0,
    hidden: 0,
    removed: 0,
    uncertain: 0,
    lastVerifiedAt: null,
    ...overrides,
  }
}

const mountedApps: ReturnType<typeof createApp>[] = []

function mountPanel(props: Record<string, unknown>) {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    setup: () => () => h(PopupHost, null, {
      default: () => h(MediaIndexPanel as never, props),
    }),
  })
  app.mount(root)
  mountedApps.push(app)
  return root
}

afterEach(() => {
  mountedApps.splice(0).forEach(a => a.unmount())
  document.body.innerHTML = ''
})

describe('mediaIndexPanel 交互与文案契约', () => {
  it('首次启用默认拒绝未明确勾选的用途，勾选索引权限后方可确认启用', async () => {
    const onEnable = vi.fn()
    const root = mountPanel({
      status: makeStatus({ enabled: false }),
      sidebarLabel: '刮削未启用',
      sidebarTone: 'idle',
      logs: [],
      onEnable,
      onUpdateConsent: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onDelta: vi.fn(),
      onFullForce: vi.fn(),
      onRetryFailed: vi.fn(),
      onStopActive: vi.fn(),
      onCancelQueued: vi.fn(),
      onClearLocal: vi.fn(),
      onClose: vi.fn(),
    })

    const confirmBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('确认并启用影片刮削')) as HTMLButtonElement
    expect(confirmBtn).toBeDefined()
    expect(confirmBtn.disabled).toBe(true)

    const checkboxes = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(checkboxes[0]?.checked).toBe(false)
    checkboxes[0]!.click()
    await nextTick()

    expect(confirmBtn.disabled).toBe(false)
    confirmBtn.click()
    await nextTick()
    expect(onEnable).toHaveBeenCalledTimes(1)
  })

  it('后台暂停时展示前台按需刮削与后台待处理数，增量与全量按钮置灰并提示请先继续后台', async () => {
    const onResume = vi.fn()
    const root = mountPanel({
      status: makeStatus({
        enabled: true,
        userPaused: true,
        pauseAdded: 3,
        foregroundPending: 2,
        active: {
          runId: 'bg-1',
          state: 'paused',
          stage: 'discover',
          coverage: 'listing',
          reported: 100,
          discovered: 40,
          foldersTotal: 10,
          foldersDone: 4,
          statuses: { pending: 5, matched: 30, unmatched: 3, ambiguous: 0, blocked: 0, failed: 2 },
          delta: { added: 40, updated: 0, unchanged: 0, suspect: 0, removed: 0, hidden: 0 },
          lastListAt: null,
          lastVerifiedAt: null,
          lastSidecarAt: null,
          resumeAt: null,
          blockCode: null,
          changeSeq: 12,
          indexState: 'paused',
          scrapeState: 'paused',
          work: { accepted: 40, queued: 10, running: 0, waiting: 0, matched: 25, unmatched: 3, ambiguous: 0, failed: 2, partial: 0, skipped: 0, superseded: 0, cancelled: 0, processed: 30 },
          waitingInputs: 3,
          userPaused: true,
          listed: 40,
          targeted: 1,
          gaps: [],
          mode: 'delta',
          refresh: 'reuse',
          origin: 'manual',
          startedAt: 1_700_000_000_000,
          endedAt: null,
          outcome: null,
          requestId: 'req-1',
        },
      }),
      sidebarLabel: '后台刮削已暂停',
      sidebarTone: 'paused',
      logs: [{ id: '1', at: 1_700_000_000_000, text: '2 个视频已更新资料' }],
      onEnable: vi.fn(),
      onUpdateConsent: vi.fn(),
      onPause: vi.fn(),
      onResume,
      onDelta: vi.fn(),
      onFullForce: vi.fn(),
      onRetryFailed: vi.fn(),
      onStopActive: vi.fn(),
      onCancelQueued: vi.fn(),
      onClearLocal: vi.fn(),
      onClose: vi.fn(),
    })

    expect(root.textContent).toContain('浏览时仍会优先刮削正在查看和即将显示的文件，完成后自动更新。')
    expect(root.textContent).toContain('按需刮削中 · 2 项')
    expect(root.textContent).toContain('后台待处理 3 项')
    expect(root.textContent).toContain('筛选已读 40 / 100')
    expect(root.textContent).toContain('已处理 30 / 已接收 40')

    const deltaBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === '增量刮削') as HTMLButtonElement
    const forceBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('全量重新刮削')) as HTMLButtonElement
    const resumeBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === '继续后台') as HTMLButtonElement

    expect(deltaBtn.disabled).toBe(true)
    expect(deltaBtn.title).toBe('请先继续后台')
    expect(forceBtn.disabled).toBe(true)

    resumeBtn.click()
    await nextTick()
    expect(onResume).toHaveBeenCalledTimes(1)
  })
})
