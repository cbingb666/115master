import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import { updateSponsors } from './sync-sponsors.mjs'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const credentials = { userId: 'fixture-creator', token: 'fixture-token' }
const avatar = 'https://pic1.afdiancdn.com/default/avatar/avatar-purple.png'
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==', 'base64')

function count(total) {
  return Response.json({
    ec: 200,
    data: { total_count: total, list: [{ user: { name: 'private-name' }, all_sum_amount: 'private-amount' }] },
  })
}

function profile(visible = 1) {
  return Response.json({ ec: 200, data: { user: { user_id: credentials.userId, creator: { show_sponsor_list: visible } } } })
}

function page(list, more = 0) {
  return Response.json({ ec: 200, data: { list, has_more: more } })
}

function sync(text, ...responses) {
  return updateSponsors(text, {
    ...credentials,
    fetchImpl: async () => responses.shift() ?? assert.fail('unexpected request'),
  })
}

test('signs only the count request and renders public avatars and full nicknames in both layouts', async (t) => {
  t.mock.method(Date, 'now', () => 1700000000000)
  const requests = []
  const result = await updateSponsors(readme, {
    ...credentials,
    async fetchImpl(url, options) {
      requests.push(url)
      if (requests.length === 1) {
        assert.equal(options.method, 'POST')
        assert.deepEqual(JSON.parse(options.body), {
          user_id: credentials.userId,
          params: '{"page":1}',
          ts: 1700000000,
          sign: 'fdbbf9ceb6a30a4c4ab5d7467bba79f1',
        })
        return count(3)
      }
      assert.equal(options.body, undefined)
      assert.equal(options.redirect, 'error')
      if (requests.length === 2)
        return profile()
      if (requests.length === 3)
        return page([{ name: '爱发电用户_示例A', user_id: 'fixture-id1', avatar }], 1)
      if (requests.length === 4)
        return page([{ name: '星河旅人', user_id: 'fixture-id2', avatar: `${avatar}?imageView2/1/` }])
      return new Response(pixel, { headers: { 'Content-Type': 'image/png' } })
    },
  })
  assert.deepEqual(requests, [
    'https://afdian.com/api/open/query-sponsor',
    'https://afdian.com/api/user/get-profile-by-slug?url_slug=115Master',
    'https://afdian.com/api/creator/get-sponsors?user_id=fixture-creator&type=new&page=1',
    'https://afdian.com/api/creator/get-sponsors?user_id=fixture-creator&type=new&page=2',
    `${avatar}?imageView2/1/w/112/h/112/format/png`,
  ])
  assert.match(result.readme, /\/badge\/爱发电-已有3人发电-d34878\?logo=githubsponsors/)
  assert.match(result.readme, /3 位朋友/)
  assert.match(result.readme, /sponsors-mobile\.svg/)
  assert.match(result.readme, /115Master\?tab=sponsor/)
  assert.doesNotMatch(JSON.stringify(result), /private-|fixture-/)
  for (const svg of [result.desktop, result.mobile]) {
    assert.match(svg, />爱发电用户_示例A<.*\n.*>星河旅人</)
    assert.equal(svg.match(/data:image\/png;base64,/g).length, 1)
    assert.equal(svg.match(/<use /g).length, 2)
  }
  const outside = text => text.replace(/^\[afdian-badge\]: .*$/m, '').replace(/<!-- afdian-sponsors:start -->[\s\S]*?<!-- afdian-sponsors:end -->/, '')
  assert.equal(outside(result.readme), outside(readme))
})

test('escapes display names, skips anonymous entries and never fetches untrusted avatar URLs', async () => {
  const result = await sync(readme, count(3), profile(), page([
    { user_id: '1', name: '<script>&</script>', avatar: 'https://pic1.afdiancdn.com.invalid/image' },
    { user_id: '2', name: '匿名用户', avatar },
    { user_id: '3', name: '小岛', avatar: 'data:image/svg+xml,untrusted' },
  ]))
  assert.match(result.desktop, /&lt;script&gt;&amp;&lt;\/script&gt;/)
  assert.doesNotMatch(result.desktop, /<script>|untrusted|匿名用户/)
  assert.equal(result.desktop.match(/<text /g).length, 2)
})

test('uses fewer columns on mobile, centers the last row and is stable on repeat runs', async () => {
  const people = Array.from({ length: 7 }, (_, i) => ({ name: '小岛', user_id: String(i) }))
  const run = text => sync(text, count(7), profile(), page(people))
  const first = await run(readme)
  assert.match(first.desktop, /translate\(384 96\)/)
  assert.match(first.mobile, /translate\(192 192\)/)
  assert.deepEqual(await run(first.readme), first)
})

test('removes old names when the creator hides the public list or the count drops to zero', async () => {
  const initial = await sync(readme, count(1), profile(), page([{ name: '蓝色星球', user_id: '1' }]))
  for (const next of [await sync(initial.readme, count(1), profile(0)), await sync(initial.readme, count(0))]) {
    assert.doesNotMatch(next.readme, /sponsors\.svg/)
    assert.match(next.readme, /sponsor-button\.svg/)
    assert.doesNotMatch(next.desktop + next.mobile, /蓝色星球/)
  }
})

test('does not touch files or make requests when a secret is missing', async (t) => {
  t.mock.method(console, 'warn', () => {})
  for (const missing of [{ userId: '' }, { token: undefined }]) {
    assert.equal(await updateSponsors(readme, {
      ...credentials,
      ...missing,
      fetchImpl: () => assert.fail('unexpected request'),
    }), null)
  }
})

test('fails before fetching when the README target is missing', async () => {
  await assert.rejects(sync(readme.replace('<!-- afdian-sponsors:end -->', '')), /Missing sponsor/)
  await assert.rejects(sync(readme.replace('[afdian-badge]:', '')), /Missing sponsor/)
})

test('rejects HTTP, API and data errors without including response contents', async () => {
  const responses = [
    new Response('private details', { status: 503 }),
    new Response('private details'),
    Response.json({ ec: 400005, em: 'private details', data: { total_count: 0 } }),
    ...[undefined, null, -1, 1.5, 'private details'].map(count),
  ]
  for (const response of responses)
    await assert.rejects(sync(readme, response), error => error.message.startsWith('Afdian') && !error.message.includes('private details'))
})

test('rejects bad pages or avatars before publishing any output', async () => {
  const user = { user_id: '1', name: '蓝色星球', avatar }
  await assert.rejects(sync(readme, count(2), profile(), page([], 1)), /invalid public/)
  await assert.rejects(sync(readme, count(2), profile(), page([user], 1), page([user])), /inconsistent/)
  await assert.rejects(sync(readme, count(2), profile(), page([user], 1), new Response('', { status: 500 })), /HTTP 500/)
  await assert.rejects(sync(readme, count(1), profile(), page([user]), new Response('<svg/>')), /invalid avatar/)
})
