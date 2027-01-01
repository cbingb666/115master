// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import PKG from '@/../package.json'
import { isReturningSession, useSponsorBoot } from '../useSponsorBoot'

const open = vi.fn()
vi.mock('../SponsorDialog', () => ({ useSponsorDialog: () => open }))

afterEach(() => {
  open.mockClear()
  localStorage.clear()
  sessionStorage.clear()
})

it('waits for a new session, including across in-tab remounts', () => {
  expect(isReturningSession()).toBe(false)
  expect(isReturningSession()).toBe(false)
  sessionStorage.clear()
  expect(isReturningSession()).toBe(true)
})

it('keeps prompting on startup until the sponsor link is clicked', () => {
  localStorage.setItem('115master_sponsor_shown', 'true')
  useSponsorBoot()
  useSponsorBoot()
  expect(open).toHaveBeenCalledTimes(2)
  expect(localStorage.getItem('115master_sponsor_clicked_version')).toBeNull()
})

it('prompts again when the recorded click belongs to an older version', () => {
  localStorage.setItem('115master_sponsor_clicked_version', '0.0.1')
  useSponsorBoot()
  expect(open).toHaveBeenCalledOnce()
  expect(localStorage.getItem('115master_sponsor_clicked_version')).toBe('0.0.1')
})

it('skips the automatic prompt for a click in the current version', () => {
  localStorage.setItem('115master_sponsor_clicked_version', PKG.version)
  useSponsorBoot()
  expect(open).not.toHaveBeenCalled()
})
