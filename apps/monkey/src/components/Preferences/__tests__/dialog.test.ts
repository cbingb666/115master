import { beforeEach, expect, it } from 'vitest'
import { isReadonly } from 'vue'
import {
  resetPreferencesDialog,
  usePreferencesDialog,
  usePreferencesDialogState,
} from '../dialog'

beforeEach(resetPreferencesDialog)

it('uses a multi-level section as the complete preference location', () => {
  usePreferencesDialog()(['player', 'shortcuts'])

  const state = usePreferencesDialogState()

  expect(state.visible.value).toBe(true)
  expect(state.section.value).toEqual(['player', 'shortcuts'])
  expect(state).not.toHaveProperty('path')
})

it('exposes preference state without a writable bypass', () => {
  const state = usePreferencesDialogState()

  expect(isReadonly(state.visible)).toBe(true)
  expect(isReadonly(state.section)).toBe(true)
})
