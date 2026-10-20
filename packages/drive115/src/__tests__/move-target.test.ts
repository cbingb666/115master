import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { FileApiClient } from '../clients/file/client.ts'
import { Crypto115 } from '../core/crypto.ts'

function response(data: unknown) {
  return Promise.resolve(new Response(JSON.stringify(data)))
}

describe('recent move targets', () => {
  it('gets the official move target history with the default page', async () => {
    const get = vi.fn().mockImplementation(() => response({
      state: true,
      data: {
        total: 1,
        list: [{
          history_id: 'history-1',
          type: 1,
          user_id: 115,
          cid: 'folder-1',
          aid: '1',
          pid: '0',
          n: '电影',
          pc: '',
          s: 0,
          fc: 0,
          hdf: 0,
          sha1: '',
          t: '1700000000',
          te: '1700000000',
          tp: '1700000000',
        }],
      },
    }))
    const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
    const client = new FileApiClient({
      fetchRequest: request,
      proApiRequest: request,
      crypto115: new Crypto115(),
    })

    const result = await client.getMoveTargets()

    expect(result.data).toMatchObject({
      total: 1,
      list: [{ cid: 'folder-1', n: '电影' }],
    })
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('webapi.115.com/history/move_target_list'),
      {
        params: {
          aid: 1,
          cid: '0',
          max_size: '',
          offset: 0,
          limit: 50,
          show_dir: 1,
          o: '',
          asc: '',
          nf: 1,
          qid: 0,
          natsort: 1,
          source: '',
          format: 'json',
          type: '',
          search_value: '',
        },
      },
    )
  })
})
