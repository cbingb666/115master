import { GM_notification } from '$'
import { GfriendsActressDB } from '@115master/movie-source/actress'
import { ACTRESS_CACHE_TTL_MS, dataCache } from '@/utils/cache'
import { appLogger } from '@/utils/logger'
import { GMRequest } from '@/utils/request/gmRequest'

let request: GMRequest | undefined

export const actressFaceDB = new GfriendsActressDB({
  transport: (url, options) => {
    request ??= new GMRequest()
    return request.get(url, options)
  },
  cache: dataCache,
  cacheDurationMs: ACTRESS_CACHE_TTL_MS,
  notify: message => GM_notification(message),
  logger: appLogger.sub('ActressFaceDB'),
})
