import { GM_notification } from '$'
import { GfriendsActressDB } from '@115master/movie-source/actress'
import { githubCdnUrl } from '@115master/shared/cdn'
import { ACTRESS_CACHE_TTL_MS, dataCache } from '@/utils/cache'
import { appLogger } from '@/utils/logger'
import { GMRequest } from '@/utils/request/gmRequest'

export const GFRIENDS_REPO_CDN_URL = githubCdnUrl({
  owner: 'gfriends',
  repo: 'gfriends',
  ref: 'latest',
})

export const GFRIENDS_FILETREE_URLS = [
  githubCdnUrl({
    owner: 'gfriends',
    repo: 'gfriends',
    ref: 'latest',
    path: 'Filetree.json',
  }),
  // eslint-disable-next-line no-restricted-syntax -- 历史故障兜底：jsDelivr 更新 Filetree.json 失败时回退 GitHub 源站（e24760c0）
  'https://raw.githubusercontent.com/gfriends/gfriends/master/Filetree.json',
] as const

let request: GMRequest | undefined

export const actressFaceDB = new GfriendsActressDB({
  repoBaseUrl: GFRIENDS_REPO_CDN_URL,
  filetreeUrls: GFRIENDS_FILETREE_URLS,
  transport: (url, options) => {
    request ??= new GMRequest()
    return request.get(url, options)
  },
  cache: dataCache,
  cacheDurationMs: ACTRESS_CACHE_TTL_MS,
  notify: message => GM_notification(message),
  logger: appLogger.sub('ActressFaceDB'),
})
