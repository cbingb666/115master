// @vitest-environment jsdom

import type { ShortcutControls } from '../shortcuts.runtime.types.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref, shallowRef } from 'vue'
import { DEFAULT_SHORTCUT_HANDLERS } from '../shortcuts.actions.js'
import { DEFAULT_ACTION_CATALOG } from '../shortcuts.catalog.js'
import { ACTION_GROUPS, DEFAULT_ACTION_KEY_BINDINGS } from '../shortcuts.const.js'
import { calculateAllConflicts, formatKeyDisplay, isEditableElement, matchAction } from '../shortcuts.utils.js'
import { useShortcutListener } from '../useShortcutListener.js'
import { useShortcutsModel } from '../useShortcutsModel.js'

function createCaptureControls(clipModeActive = false) {
  const playerCore = shallowRef({ togglePlay: vi.fn() })
  const capture = {
    clipModeActive: shallowRef(clipModeActive),
    screenshot: vi.fn(),
    toggleQuickGif: vi.fn(),
    toggleClipMode: vi.fn(),
    setClipStartAtCurrent: vi.fn(),
    setClipEndAtCurrent: vi.fn(),
    toggleClipLoop: vi.fn(),
  }
  return {
    controls: { playerCore, capture } as unknown as ShortcutControls,
    playerCore,
    capture,
  }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('capture shortcuts', () => {
  it('matches Shift+K and keeps progress slot indexes after clearing a binding', () => {
    const model = useShortcutsModel(ref({ actionKeyBindings: {} }))
    const match = (init: KeyboardEventInit) => matchAction(
      new KeyboardEvent('keydown', init),
      model.mergedActionKeyBindings.value,
      DEFAULT_SHORTCUT_HANDLERS,
    )

    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })?.actionKey).toBe('shortcuts')
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true, ctrlKey: true })).toBeNull()
    expect(model.getActionList().find(action => action.key === 'progress')?.keyBindings)
      .toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])

    model.updateActionKeyBindings('progress', ['0', '', '2', '3', '4', '5', '6', '7', '8', '9'])
    expect(match({ code: 'Digit1', key: '1' })).toBeNull()
    expect(match({ code: 'Digit2', key: '2' })).toMatchObject({ actionKey: 'progress', index: 2 })

    model.updateActionKeyBindings('shortcuts', [])
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })).toBeNull()
    model.resetActionKeyBindings('shortcuts')
    expect(match({ code: 'KeyK', key: 'K', shiftKey: true })?.actionKey).toBe('shortcuts')
  })

  it('registers the CAPTURE group with zero default binding conflicts', () => {
    expect(ACTION_GROUPS.CAPTURE).toEqual({ key: 'capture', name: '截图 / 截取' })

    const captureKeys = [
      'captureScreenshot',
      'captureQuickGif',
      'toggleClipMode',
      'clipSetStart',
      'clipSetEnd',
      'clipToggleLoop',
    ] as const

    for (const key of captureKeys) {
      expect(DEFAULT_ACTION_CATALOG[key].group).toEqual(ACTION_GROUPS.CAPTURE)
      expect(DEFAULT_SHORTCUT_HANDLERS[key]).toBeDefined()
    }

    expect(DEFAULT_ACTION_KEY_BINDINGS.captureScreenshot).toEqual(['Shift+c'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.captureQuickGif).toEqual(['g'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.toggleClipMode).toEqual(['x'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipSetStart).toEqual(['i'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipSetEnd).toEqual(['o'])
    expect(DEFAULT_ACTION_KEY_BINDINGS.clipToggleLoop).toEqual(['l'])

    expect(formatKeyDisplay('Shift+c')).toBe('⇧ + C')
    expect(calculateAllConflicts(DEFAULT_ACTION_KEY_BINDINGS).size).toBe(0)
  })

  it('dispatches capture handlers and restricts clipToggleLoop to active clip mode', () => {
    const { controls, capture } = createCaptureControls(false)
    const fakeEvent = { code: 'KeyC', key: 'C', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false } as KeyboardEvent
    const match = matchAction(fakeEvent, DEFAULT_ACTION_KEY_BINDINGS, DEFAULT_SHORTCUT_HANDLERS)
    expect(match?.actionKey).toBe('captureScreenshot')

    DEFAULT_SHORTCUT_HANDLERS.captureScreenshot.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.captureQuickGif.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.toggleClipMode.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.clipSetStart.keydown(controls, fakeEvent, match!)
    DEFAULT_SHORTCUT_HANDLERS.clipSetEnd.keydown(controls, fakeEvent, match!)

    expect(capture.screenshot).toHaveBeenCalledOnce()
    expect(capture.toggleQuickGif).toHaveBeenCalledOnce()
    expect(capture.toggleClipMode).toHaveBeenCalledOnce()
    expect(capture.setClipStartAtCurrent).toHaveBeenCalledOnce()
    expect(capture.setClipEndAtCurrent).toHaveBeenCalledOnce()

    expect(DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.when?.(controls)).toBe(false)
    capture.clipModeActive.value = true
    expect(DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.when?.(controls)).toBe(true)
    DEFAULT_SHORTCUT_HANDLERS.clipToggleLoop.keydown(controls, fakeEvent, match!)
    expect(capture.toggleClipLoop).toHaveBeenCalledOnce()
  })

  it('classifies text-entry inputs as editable while allowing non-text input controls', () => {
    const defaultInput = document.createElement('input')
    expect(isEditableElement(defaultInput)).toBe(true)

    const textInputTypes = [
      'text',
      'search',
      'url',
      'tel',
      'email',
      'password',
      'number',
      'date',
      'time',
      'datetime-local',
      'month',
      'week',
    ]
    for (const type of textInputTypes) {
      const input = document.createElement('input')
      input.type = type
      expect(isEditableElement(input), `input[type=${type}] should be editable`).toBe(true)
    }

    const nonTextInputTypes = [
      'radio',
      'checkbox',
      'button',
      'submit',
      'reset',
      'range',
      'color',
      'file',
      'image',
      'hidden',
    ]
    for (const type of nonTextInputTypes) {
      const input = document.createElement('input')
      input.type = type
      expect(isEditableElement(input), `input[type=${type}] should not block shortcuts`).toBe(false)
    }

    expect(isEditableElement(document.createElement('textarea'))).toBe(true)
    expect(isEditableElement(document.createElement('select'))).toBe(true)

    const editableDiv = document.createElement('div')
    Object.defineProperty(editableDiv, 'isContentEditable', { value: true })
    expect(isEditableElement(editableDiv)).toBe(true)
    expect(isEditableElement(document.createElement('div'))).toBe(false)
    expect(isEditableElement(null)).toBe(false)
  })

  it('still dispatches Space and capture shortcuts when a radio input holds focus', () => {
    const { controls, playerCore, capture } = createCaptureControls(true)
    const radio = document.createElement('input')
    radio.type = 'radio'
    const textInput = document.createElement('input')
    textInput.type = 'text'
    document.body.append(radio, textInput)

    const scope = effectScope()
    scope.run(() => {
      useShortcutListener({
        controls,
        recordState: { isRecording: ref(false), startRecording: vi.fn(), stopRecording: vi.fn() },
        handlers: computed(() => DEFAULT_SHORTCUT_HANDLERS),
        keyBindings: computed(() => DEFAULT_ACTION_KEY_BINDINGS),
        acceptKey: () => true,
        acceptAction: () => true,
      })
    })

    const fire = (target: HTMLElement, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      target.dispatchEvent(event)
      return event
    }

    const spaceEvent = fire(radio, { code: 'Space', key: ' ' })
    expect(spaceEvent.defaultPrevented).toBe(true)
    expect(playerCore.value.togglePlay).toHaveBeenCalledOnce()

    fire(radio, { code: 'KeyI', key: 'i' })
    fire(radio, { code: 'KeyO', key: 'o' })
    fire(radio, { code: 'KeyL', key: 'l' })
    fire(radio, { code: 'KeyX', key: 'x' })
    fire(radio, { code: 'KeyG', key: 'g' })
    fire(radio, { code: 'KeyC', key: 'C', shiftKey: true })

    expect(capture.setClipStartAtCurrent).toHaveBeenCalledOnce()
    expect(capture.setClipEndAtCurrent).toHaveBeenCalledOnce()
    expect(capture.toggleClipLoop).toHaveBeenCalledOnce()
    expect(capture.toggleClipMode).toHaveBeenCalledOnce()
    expect(capture.toggleQuickGif).toHaveBeenCalledOnce()
    expect(capture.screenshot).toHaveBeenCalledOnce()

    /** 文本输入框聚焦时仍应拦截快捷键，不触发播放器动作。 */
    fire(textInput, { code: 'Space', key: ' ' })
    fire(textInput, { code: 'KeyX', key: 'x' })
    expect(playerCore.value.togglePlay).toHaveBeenCalledOnce()
    expect(capture.toggleClipMode).toHaveBeenCalledOnce()

    scope.stop()
  })
})
