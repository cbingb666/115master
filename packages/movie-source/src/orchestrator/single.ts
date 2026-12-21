import type { MovieSourceResult } from '../model/types.ts'
import type { MovieSourceProvider } from '../providers/types.ts'
import { isScraperError } from '../model/errors.ts'

export interface CodeOrOshashLookupOptions {
  avNumber?: string
  duration?: number
  signal: AbortSignal
  findByCode: (code: string, signal: AbortSignal, duration?: number) => Promise<MovieSourceResult | undefined>
  findByOshash: (oshash: string, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
  loadOshash: () => Promise<string>
}

/** 播放页资料库查询策略：有番号先按番号+时长查，未命中才按需计算 OSHASH 降级；番号查询出错时不降级。 */
export async function lookupByCodeOrOshash(options: CodeOrOshashLookupOptions): Promise<MovieSourceResult | undefined> {
  const { avNumber, duration, signal, findByCode, findByOshash, loadOshash } = options
  if (avNumber) {
    const movie = await findByCode(avNumber, signal, duration)
    signal.throwIfAborted()
    if (movie)
      return movie
  }
  const hash = await loadOshash()
  signal.throwIfAborted()
  return findByOshash(hash, signal)
}

export interface FallbackLookupOptions {
  avNumber: string
  signal?: AbortSignal
  isCancelled?: () => boolean
}

/** 单条目多源回退策略（供官方旧列表等场景）：先按序查全部缓存，再按序请求线上源，未找到时继续下一源。 */
export async function lookupWithCacheFallback(
  providers: readonly MovieSourceProvider[],
  options: FallbackLookupOptions,
): Promise<MovieSourceResult | undefined> {
  const { avNumber, signal, isCancelled } = options
  const cancelled = () => Boolean(signal?.aborted || isCancelled?.())

  for (const provider of providers) {
    if (!provider.getCached)
      continue
    const cached = await provider.getCached(avNumber)
    if (cancelled())
      return undefined
    if (cached)
      return cached
  }

  for (const [index, provider] of providers.entries()) {
    try {
      const info = await provider.lookup({ code: avNumber }, {
        signal: signal ?? new AbortController().signal,
        strict: false,
      })
      if (cancelled())
        return undefined
      if (info)
        return info
    }
    catch (error) {
      if (cancelled())
        return undefined
      if (index === providers.length - 1 && !isScraperError(error, 'not_found'))
        throw error
    }
  }
  return undefined
}
