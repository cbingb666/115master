import { openSnapshot } from '@115master/offline-catalog'

let reader: ReturnType<typeof openSnapshot> | undefined

globalThis.onmessage = async ({ data }: MessageEvent<{ id: number, keys: string[], index?: File, data?: File }>) => {
  try {
    if (data.index && data.data)
      reader = openSnapshot(data.index, data.data)
    if (!reader)
      throw new Error('读取器尚未初始化')
    const rows = await (await reader).lookupMany(data.keys)
    globalThis.postMessage({ id: data.id, rows })
  }
  catch {
    globalThis.postMessage({ id: data.id, error: true })
  }
}
