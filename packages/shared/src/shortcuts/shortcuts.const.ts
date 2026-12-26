/**
 * 热键 Const
 * @link Keyboard_event_code_values https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values
 * @link Keyboard_event_key_values https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_key_values
 * @link KeyboardEvent/key https://developer.mozilla.org/zh-CN/docs/Web/API/KeyboardEvent/key
 * @link KeyboardEvent/code https://developer.mozilla.org/zh-CN/docs/Web/API/KeyboardEvent/code
 */

import type {
  DisplayKeyNameMap,
  Platform,
} from './shortcuts.types.js'

/** 绑定键分隔符 */
export const KEY_BINDING_SEPARATOR = '+'

/** 多层按键映射表 */
export const MULTI_LAYER_KEYS: Record<string, string> = {
  Space: 'Space', // 为了替换原本 Space key 是 ' ' 的问题，导致配置看起来比较怪异
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: '\'',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
}

/** 修饰键 */
export const MODIFIERS = {
  Shift: 'Shift',
  Alt: 'Alt',
  Control: 'Control',
  Meta: 'Meta',
}

/** 按键显示名称映射（基础部分） */
export const BASE_DISPLAY_KEY_NAME_MAP: DisplayKeyNameMap = {
  // 特殊键
  Enter: '↵',
  Backspace: '⌫',
  Delete: 'Del',
  Escape: 'Esc',
  Tab: 'Tab',
  CapsLock: 'Caps',

  // 方向键
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',

  // 修饰键（静态默认值）
  Control: 'Ctrl',
  Shift: '⇧',

  // 功能键
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Insert: 'Ins',
}

/** 按键显示名称映射（动态部分, 按 Platform 映射） */
export const PLATFORM_DISPLAY_KEY_NAME_MAP = {
  windows: {
    Meta: 'Win',
    Alt: 'Alt',
  },
  linux: {
    Meta: 'Super',
    Alt: 'Alt',
  },
  mac: {
    Meta: '⌘',
    Alt: '⌥',
  },
} satisfies Record<Platform, DisplayKeyNameMap>
