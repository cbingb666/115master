import { createSharedComposable, useMediaQuery } from '@vueuse/core'

// 与 styles/app.css 的 app-compact 保持一致。
export const useAppCompact = createSharedComposable(() => useMediaQuery(
  '((width < 40rem) or ((width < 56rem) and (orientation: portrait)) or ((pointer: coarse) and (height <= 30rem)))',
))
