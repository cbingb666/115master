import type { CdnModuleSource } from '@115master/shared/cdn'
import { unsafeWindow } from '$'
import { importCdnModuleInWindow } from '@115master/shared/cdn'

export function loadESM<T>(source: CdnModuleSource): Promise<T> {
  const target = source.frame ? Reflect.get(unsafeWindow, source.frame.name) : unsafeWindow
  return importCdnModuleInWindow(source, target)
}
