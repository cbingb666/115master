// @vitest-environment jsdom

import { GM_setValue } from 'vite-plugin-monkey/dist/client'
import { expect, it, vi } from 'vitest'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { readThePornDB, watchThePornDB } from '@/preferences/thePornDB'

it('仅从用户脚本存储同步令牌，忽略页面存储，卸载后停止同步', () => {
  const key = GM_VALUE_KEY.THEPORNDB_API_KEY
  const apiKey = 'example-theporndb-key'
  localStorage.setItem('115Master_user_settings', JSON.stringify({ thePornDB: { apiKey: 'page-key' } }))
  expect(readThePornDB()?.apiKey).toBe('')
  const update = vi.fn()
  const stop = watchThePornDB(update)
  GM_setValue(key, apiKey)
  expect(update).toHaveBeenCalledExactlyOnceWith({ apiKey })
  stop()
  GM_setValue(key, '')
  expect(update).toHaveBeenCalledOnce()
})
