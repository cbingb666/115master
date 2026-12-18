// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://115.com/web/lixian/master/magnet/?url=magnet%3A%3Fxt%3Durn%3Abtih%3A0123456789abcdef0123456789abcdef01234567"}

import { expect, it } from 'vitest'

it('保留磁力中转页的原始地址且不追加 #/', async () => {
  await import('../router')

  expect(window.location.href).toBe(
    'https://115.com/web/lixian/master/magnet/?url=magnet%3A%3Fxt%3Durn%3Abtih%3A0123456789abcdef0123456789abcdef01234567',
  )
})
