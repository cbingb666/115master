import { getPlatform } from './shortcuts.utils.js'

const mac = getPlatform() === 'mac'

export const SUBTITLE_PREVIEW_KEYS = {
  findSubtitle: mac ? ['Meta+f', 'Control+f'] : ['Control+f', 'Meta+f'],
  nextMatch: ['Enter'],
  previousMatch: ['Shift+Enter'],
  nextCue: ['Tab'],
  previousCue: ['Shift+Tab'],
  closeSubtitle: ['Escape'],
}
