import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export function within(parent: string, child: string) {
  const part = relative(parent, child)
  return !part || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part))
}

/** 授权目录本身可能经由系统别名挂载。只跳过当前不存在的挂载点。 */
export async function* availableRoots(roots: string[]) {
  for (const root of roots) {
    const path = resolve(root)
    try {
      yield { path, canonical: await realpath(path) }
    }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
        throw cause
    }
  }
}
