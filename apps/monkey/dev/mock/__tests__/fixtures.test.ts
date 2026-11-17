import { stat } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import fixtures from '../fixtures.json'
import { createMockWorld } from '../world'

describe('本地演示素材', () => {
  it('新增文件的下载地址指向实际素材，大小与文件信息一致', async () => {
    const world = createMockWorld()
    for (const fixture of fixtures) {
      const node = world.byPickcode(fixture.pickcode)
      const asset = new URL(`../public${new URL(node.url).pathname}`, import.meta.url)
      expect((await stat(asset)).size, fixture.name).toBe(fixture.size)
      expect(fixture.size).toBeGreaterThan(0)
      expect(new URL(node.url).pathname).toBe(fixture.url)
    }
  })
})
