import type { IRequest } from '@115master/shared'
import { expect, it, vi } from 'vitest'
import { VideoApiClient } from '../clients/video/client.ts'
import { Crypto115 } from '../core/crypto.ts'

it('reads video duration and dimensions with a cancellable request', async () => {
  /** Mirrors the verified /files/video sample; no signed playback URLs are needed. */
  const get = vi.fn().mockResolvedValue(new Response(JSON.stringify({ state: true, play_long: '10', width: '1280', height: '720' })))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const client = new VideoApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  const signal = new AbortController().signal
  const params = { pickcode: 'example', share_id: '0', local: '1' }
  expect(await client.getFilesVideo(params, signal)).toMatchObject({ state: true, play_long: '10', width: '1280', height: '720' })
  expect(get).toHaveBeenCalledWith('https://webapi.115.com/files/video', { params, signal })
})
