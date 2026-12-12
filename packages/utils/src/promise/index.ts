/**
 * 延迟 Promise
 * @param ms 延迟时间
 * @returns 延迟 Promise
 */
export function promiseDelay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 带超时功能的 Promise
 * @param fn 函数
 * @param timeout 超时时间
 * @returns 结果
 */
export async function promiseWithTimeout<T>(fn: () => Promise<T>, timeout: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timeout')), timeout)
      }),
    ])
  }
  finally {
    clearTimeout(timer)
  }
}
