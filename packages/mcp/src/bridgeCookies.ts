import { Cookie, CookieJar } from 'tough-cookie'
import { z } from 'zod'

const importedCookies = z.object({
  cookies: z.array(z.object({
    name: z.enum(['UID', 'CID', 'SEID', 'KID']),
    value: z.string().min(1).max(4096),
    domain: z.string().max(255),
    path: z.string().max(1024).default('/'),
    secure: z.boolean().optional(),
    httpOnly: z.boolean().optional(),
    expirationDate: z.number().optional(),
  }).strict()).min(1).max(32),
}).strict()

export async function bridgeCookieJar(value: unknown) {
  const input = importedCookies.parse(value)
  const jar = new CookieJar()
  for (const item of input.cookies) {
    const domain = item.domain.replace(/^\./, '').toLowerCase()
    if (domain !== '115.com' && !domain.endsWith('.115.com'))
      throw new Error('Cookie domain rejected')
    await jar.setCookie(new Cookie({ key: item.name, value: item.value, domain, path: item.path, secure: true, httpOnly: item.httpOnly, ...(item.expirationDate ? { expires: new Date(item.expirationDate * 1000) } : {}) }), `https://${domain}/`)
  }
  return jar
}
