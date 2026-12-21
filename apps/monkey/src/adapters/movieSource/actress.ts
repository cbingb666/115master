import { GM_notification } from '$'
import { GfriendsActressDB } from '@115master/movie-source/actress'
import { actressFaceCache } from '@/utils/cache/actressFaceCache'
import { appLogger } from '@/utils/logger'
import { GMRequest } from '@/utils/request/gmRequest'

let request: GMRequest | undefined

export const actressFaceDB = new GfriendsActressDB({
  transport: (url, options) => {
    request ??= new GMRequest()
    return request.get(url, options)
  },
  cache: actressFaceCache,
  notify: message => GM_notification(message),
  logger: appLogger.sub('ActressFaceDB'),
})
