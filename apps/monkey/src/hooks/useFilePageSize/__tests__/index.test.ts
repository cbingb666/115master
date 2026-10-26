// @vitest-environment jsdom

import { afterEach, expect, it } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { useFilePageSize } from '..'

const scopes: ReturnType<typeof effectScope>[] = []

function preference() {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useFilePageSize())!
}

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  localStorage.clear()
})

it('忽略旧分页数量，默认使用 30 条', () => {
  localStorage.setItem('115Master_pageSize', '500')
  expect(preference().value).toBe(30)
  expect(localStorage.getItem('115Master_pageSize')).toBe('500')
})

it('通过新存储键保存并同步分页数量', async () => {
  const first = preference()
  const second = preference()
  first.value = 100
  await nextTick()
  expect(second.value).toBe(100)
  expect(localStorage.getItem('115Master_file_page_size')).toBe('100')
  expect(preference().value).toBe(100)
  expect(localStorage.getItem('115Master_pageSize')).toBeNull()
})
