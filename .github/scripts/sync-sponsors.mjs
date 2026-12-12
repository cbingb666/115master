import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { env } from 'node:process'
import { sponsorLimit, sponsorWalls } from './sponsor-wall.mjs'

async function request(fetchImpl, path, options) {
  const response = await fetchImpl(`https://afdian.com/api/${path}`, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok)
    throw new Error(`Afdian HTTP ${response.status}`)

  /** 响应可能含有签名调试信息和账号资料，日志只保留错误码。 */
  const result = await response.json().catch(() => null)
  if (result?.ec !== 200) {
    const code = Number.isInteger(result?.ec) ? result.ec : 'invalid response'
    throw new Error(`Afdian API error (${code})`)
  }
  return result.data
}

/** 签名接口仅取累计人数，头像和昵称以未登录的访客能看到的发电榜为准。 */
async function sponsorCount(fetchImpl, userId, token) {
  const params = JSON.stringify({ page: 1 })
  const ts = Math.floor(Date.now() / 1000)
  const sign = createHash('md5').update(`${token}params${params}ts${ts}user_id${userId}`).digest('hex')
  const data = await request(fetchImpl, 'open/query-sponsor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, params, ts, sign }),
  })
  if (!Number.isSafeInteger(data?.total_count) || data.total_count < 0)
    throw new Error('Afdian returned an invalid sponsor count')
  return data.total_count
}

async function publicSponsors(fetchImpl, userId, count) {
  const profile = await request(fetchImpl, 'user/get-profile-by-slug?url_slug=115Master')
  if (profile?.user?.user_id !== userId)
    throw new Error('Afdian public profile does not match the configured creator')
  if (profile.user.creator?.show_sponsor_list !== 1)
    return []

  const sponsors = []
  const seen = new Set()
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ user_id: userId, type: 'new', page })
    const data = await request(fetchImpl, `creator/get-sponsors?${query}`)
    if (!Array.isArray(data?.list) || ![0, 1].includes(data.has_more) || (data.has_more && !data.list.length))
      throw new Error(`Afdian returned invalid public sponsor data on page ${page}`)

    for (const user of data.list) {
      if (!user?.user_id || seen.has(user.user_id) || seen.size >= count)
        throw new Error('Afdian returned inconsistent public sponsor data')
      seen.add(user.user_id)
      const name = typeof user.name === 'string' ? user.name.trim() : ''
      if (name && !/^(?:匿名(?:用户|赞助者)?|anonymous)$/i.test(name))
        sponsors.push({ name, avatar: user.avatar })
      /** 接口按时间倒序返回。星图填满后不再翻页，总人数由签名接口提供。 */
      if (sponsors.length === sponsorLimit)
        return sponsors
    }
    if (!data.has_more)
      return sponsors
  }
}

function sponsorSection(count, visible) {
  const thanks = count ? `感谢 <strong>${count} 位朋友</strong>为 115Master 发电。` : '感谢每一位支持 115Master 的朋友。'
  const preview = count > sponsorLimit && visible === sponsorLimit ? `图中展示最近 ${visible} 位公开赞助者，` : ''
  const wall = visible
    ? `<p align="center">
  <a href="https://afdian.com/a/115Master?tab=sponsor" title="查看完整赞助名单">
    <picture>
      <source media="(prefers-reduced-motion: reduce) and (max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg#still" />
      <source media="(prefers-reduced-motion: reduce)" srcset="./.github/img/sponsors.svg#still" />
      <source media="(max-width: 760px)" srcset="./.github/img/sponsors-mobile.svg" />
      <img src="./.github/img/sponsors.svg" alt="感谢 ${count} 位朋友为 115Master 发电，${preview}查看爱发电公开赞助名单" />
    </picture>
  </a>
</p>
`
    : `<p align="center">${thanks}</p>\n`
  return `<!-- afdian-sponsors:start -->
${wall}
<p align="center">
  <a href="https://afdian.com/a/115Master"><img src="./.github/img/sponsor-button.svg" alt="成为赞助者" /></a>
</p>
<!-- afdian-sponsors:end -->`
}

export async function updateSponsors(readme, { userId, token, fetchImpl = fetch }) {
  if (!userId || !token) {
    console.warn('::warning::Set AFDIAN_USER_ID and AFDIAN_API_TOKEN to sync sponsors.')
    return null
  }

  const badge = /^(\[afdian-badge\]: https:\/\/img\.shields\.io\/badge\/)[^-\s]+-[^-\s]+-/m
  const section = /<!-- afdian-sponsors:start -->\n[\s\S]*?<!-- afdian-sponsors:end -->/
  if (!badge.test(readme) || !section.test(readme))
    throw new Error('Missing sponsor badge or list markers in README.md')

  const count = await sponsorCount(fetchImpl, userId, token)
  const sponsors = count ? await publicSponsors(fetchImpl, userId, count) : []
  const walls = await sponsorWalls(sponsors, fetchImpl, count)
  const updated = readme
    .replace(badge, `$1爱发电-已有${count}人发电-`)
    .replace(section, sponsorSection(count, sponsors.length))

  return { readme: updated, ...walls }
}

if (import.meta.main) {
  const updated = await updateSponsors(readFileSync('README.md', 'utf8'), {
    userId: env.AFDIAN_USER_ID?.trim(),
    token: env.AFDIAN_API_TOKEN?.trim(),
  })
  if (updated) {
    writeFileSync('README.md', updated.readme)
    writeFileSync('.github/img/sponsors.svg', updated.desktop)
    writeFileSync('.github/img/sponsors-mobile.svg', updated.mobile)
  }
}
