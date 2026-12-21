import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import { updateSponsors } from './sync-sponsors.mjs'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const credentials = { userId: 'fixture-creator', token: 'fixture-token' }
const avatar = 'https://pic1.afdiancdn.com/uploads/example.png'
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

test('signs only the count request and renders public avatars and short labels with full titles in both layouts', async (t) => {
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
    `${avatar}?imageView2/1/w/64/h/64/format/png`,
  ])
  assert.match(result.readme, /\/badge\/爱发电-已有3人发电-d34878\?logo=githubsponsors/)
  assert.match(result.readme, /3 位朋友/)
  assert.match(result.readme, /sponsors-mobile\.svg/)
  assert.match(result.readme, /115Master\?tab=sponsor/)
  assert.doesNotMatch(JSON.stringify(result), /private-|fixture-/)
  for (const svg of [result.desktop, result.mobile]) {
    assert.match(svg, />爱发电用户_示例A<.*>#示例A<.*\n.*>星河旅人</)
    assert.equal(svg.match(/data:image\/png;base64,/g).length, 1)
    assert.equal(svg.match(/href="#a0"/g).length, 2)
    assert.doesNotMatch(svg, /href="#star"/)
    assert.match(svg, /感谢 <tspan [^>]+>3<\/tspan> 位朋友/)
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
  assert.equal(result.desktop.match(/<title>/g).length, 2)
})

test('uses stars for default avatars without downloading them', async () => {
  const user = { user_id: '1', name: '小岛', avatar: 'https://pic1.afdiancdn.com/default/avatar/avatar-purple.png' }
  const result = await sync(readme, count(1), profile(), page([user]))
  for (const svg of [result.desktop, result.mobile]) {
    assert.match(svg, /href="#star"/)
    assert.doesNotMatch(svg, /<image /)
  }
})

test('fits every wall size without overlapping portraits or nicknames', async () => {
  for (let length = 1; length <= 24; length++) {
    const people = Array.from({ length }, (_, i) => ({ name: `星空下的旅行者${i}`, user_id: String(i) }))
    const run = text => sync(text, count(length), profile(), page(people))
    const first = await run(readme)
    assert.deepEqual(await run(first.readme), first)
    for (const svg of [first.desktop, first.mobile]) {
      const [, width, height] = svg.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number)
      const positions = svg.matchAll(/translate\((\d+) (\d+)\)"><title>.*?<text y="(-?\d+)" textLength="76"/g)
      const stars = Array.from(positions, ([, x, y, offset]) => ({ x: Number(x), y: Number(y), label: Number(y) + Number(offset) - 5 }))
      assert.equal(stars.length, length)
      if (length > 1)
        assert.match(svg, /<polyline /)
      for (const star of stars) {
        assert.ok(star.x >= 42 && star.x <= width - 42)
        assert.ok(star.label > 65 && star.label < height - 106)
        for (const other of stars) {
          if (star === other)
            continue
          const dx = Math.abs(star.x - other.x)
          assert.ok(dx >= 80 || Math.abs(star.label - other.label) >= 20, 'labels overlap')
          assert.ok(dx >= 56 || Math.abs(star.label - other.y) >= 25, 'label overlaps a portrait')
          assert.ok(Math.hypot(dx, star.y - other.y) >= 32, 'portraits overlap')
        }
      }
    }
  }
})

test('stops at the latest 24 public sponsors and preserves the overall count and list link', async () => {
  const people = Array.from({ length: 25 }, (_, i) => ({
    name: `星光${i}`,
    user_id: String(i),
    avatar: i === 24 ? avatar : undefined,
  }))
  const result = await sync(readme, count(5000), profile(), page([{ name: '匿名用户', user_id: 'hidden' }, ...people.slice(0, 12)], 1), page(people.slice(12), 1))
  assert.match(result.readme, /已有5000人发电/)
  assert.match(result.readme, /最近 24 位公开赞助者/)
  assert.match(result.readme, /115Master\?tab=sponsor/)
  for (const svg of [result.desktop, result.mobile]) {
    assert.equal(svg.match(/<title>/g).length, 24)
    assert.match(svg, />5000<\/tspan>/)
    assert.match(svg, /最近 24 位公开赞助者/)
    assert.match(svg, /<title>星光23<\/title>/)
    assert.doesNotMatch(svg, /星光24|匿名用户/)
    assert.ok(Number(svg.match(/height="(\d+)"/)[1]) < 800)
  }
})

test('animates star light only, with a still variant in both picture sources', async () => {
  const result = await sync(readme, count(2), profile(), page([
    { name: '云海', user_id: '1' },
    { name: '星河', user_id: '2' },
  ]))
  assert.match(result.readme, /prefers-reduced-motion: reduce.*sponsors-mobile\.svg#still/)
  assert.match(result.readme, /prefers-reduced-motion: reduce.*sponsors\.svg#still/)
  for (const svg of [result.desktop, result.mobile]) {
    assert.match(svg, /prefers-reduced-motion: no-preference/)
    assert.match(svg, /#still:target \.glow \{ animation: none/)
    assert.equal(svg.match(/class="glow"/g).length, 2)
    assert.doesNotMatch(svg, /<script|<text[^>]*class="glow"/)
  }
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
