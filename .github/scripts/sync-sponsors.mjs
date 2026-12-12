import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { env } from 'node:process'

async function queryPage(page, { userId, token, fetchImpl = fetch }) {
  const params = JSON.stringify({ page })
  const ts = Math.floor(Date.now() / 1000)
  const sign = createHash('md5').update(`${token}params${params}ts${ts}user_id${userId}`).digest('hex')
  const response = await fetchImpl('https://afdian.com/api/open/query-sponsor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, params, ts, sign }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok)
    throw new Error(`Afdian HTTP ${response.status} on page ${page}`)

  /** 接口错误可能包含签名调试信息，日志只保留页码和错误码。 */
  const result = await response.json().catch(() => null)
  if (result?.ec !== 200) {
    const code = Number.isInteger(result?.ec) ? result.ec : 'invalid response'
    throw new Error(`Afdian API error on page ${page} (${code})`)
  }
  return result.data
}

function maskedName(name) {
  if (typeof name !== 'string' || /匿名|^anonymous$/i.test(name.trim()))
    return null

  /** 只保留首尾的文字或数字，短昵称至少隐藏一个字，避免昵称引入链接或 HTML。 */
  const chars = name.match(/[\p{L}\p{N}]/gu) ?? []
  if (chars.length < 2)
    return null
  return `${chars[0]}＊＊${chars.length > 2 ? chars.at(-1) : ''}`
}

async function getSponsors(credentials) {
  const ids = new Set()
  const names = []
  let count
  let pages = 1
  for (let page = 1; page <= pages; page++) {
    const data = await queryPage(page, credentials)
    const { total_count: total, total_page: lastPage, list } = data ?? {}
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(lastPage)
      || lastPage < (total ? 1 : 0) || lastPage > Math.max(1, total) || !Array.isArray(list)) {
      throw new Error(`Afdian returned invalid sponsor data on page ${page}`)
    }

    if (page === 1) {
      count = total
      pages = lastPage
    }
    if (total !== count || lastPage !== pages || (count > 0 && !list.length))
      throw new Error('Afdian sponsor list changed during pagination')

    for (const { user } of list) {
      if (user?.user_id) {
        if (ids.has(user.user_id))
          throw new Error('Afdian returned a duplicate sponsor')
        ids.add(user.user_id)
      }
      names.push(maskedName(user?.name))
    }
  }
  if (names.length !== count)
    throw new Error('Afdian sponsor list is incomplete')

  return { count, names }
}

function sponsorList(names) {
  if (!names.length)
    return ''

  const visible = names.filter(Boolean)
  const anonymous = names.length - visible.length
  if (anonymous)
    visible.push(`匿名赞助者（${anonymous} 人）`)

  const rows = []
  for (let i = 0; i < visible.length; i += 8)
    rows.push(visible.slice(i, i + 8).join(' · '))

  return `<details>
<summary>赞助名单（共 ${names.length} 人）</summary>

按首次赞助时间从新到旧排列，昵称已脱敏。

${rows.join('<br>\n')}

</details>
`
}

export async function updateSponsors(readme, credentials) {
  if (!credentials.userId || !credentials.token) {
    console.warn('::warning::Set AFDIAN_USER_ID and AFDIAN_API_TOKEN to sync sponsors.')
    return readme
  }

  const badge = /^(\[afdian-badge\]: https:\/\/img\.shields\.io\/badge\/)[^-\s]+-[^-\s]+-/m
  const section = /<!-- afdian-sponsors:start -->\n[\s\S]*?<!-- afdian-sponsors:end -->/
  if (!badge.test(readme) || !section.test(readme))
    throw new Error('Missing sponsor badge or list markers in README.md')

  const { count, names } = await getSponsors(credentials)
  return readme
    .replace(badge, `$1爱发电-已有${count}人发电-`)
    .replace(section, `<!-- afdian-sponsors:start -->\n${sponsorList(names)}<!-- afdian-sponsors:end -->`)
}

if (import.meta.main) {
  const readme = readFileSync('README.md', 'utf8')
  const updated = await updateSponsors(readme, {
    userId: env.AFDIAN_USER_ID?.trim(),
    token: env.AFDIAN_API_TOKEN?.trim(),
  })
  if (updated !== readme)
    writeFileSync('README.md', updated)
}
