export type JavOrigins = Record<'JavDB' | 'JavBus', string>

export const DEFAULT_JAV_ORIGINS: Readonly<JavOrigins> = Object.freeze({
  JavDB: 'https://javdb.com',
  JavBus: 'https://www.javbus.com',
})

export function normalizeJavOrigin(input: unknown): string | undefined {
  if (typeof input !== 'string')
    return

  const origin = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s\p{Cc}]+\/?$/iu.test(origin))
    return

  try {
    return new URL(origin).origin
  }
  catch {}
}
