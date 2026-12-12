import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import { updateSponsors } from './sync-sponsors.mjs'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const credentials = { userId: 'fixture-creator', token: 'fixture-token' }

function page(total, pages, ...names) {
  return Response.json({
    ec: 200,
    data: {
      total_count: total,
      total_page: pages,
      list: names.map(name => ({
        user: { name, user_id: `fixture-id-${name}`, avatar: 'fixture-avatar' },
        all_sum_amount: 'fixture-amount',
      })),
    },
  })
}

function sync(text, ...responses) {
  return updateSponsors(text, {
    ...credentials,
    fetchImpl: async () => responses.shift(),
  })
}

test('signs each page and updates only the badge and masked list in the project README', async (t) => {
  t.mock.method(Date, 'now', () => 1700000000000)
  const requested = []
  const updated = await updateSponsors(readme, {
    ...credentials,
    async fetchImpl(url, options) {
      assert.equal(url, 'https://afdian.com/api/open/query-sponsor')
      assert.equal(options.method, 'POST')
      const body = JSON.parse(options.body)
      const number = JSON.parse(body.params).page
      requested.push(number)
      if (number === 1) {
        assert.deepEqual(body, {
          user_id: credentials.userId,
          params: '{"page":1}',
          ts: 1700000000,
          sign: 'fdbbf9ceb6a30a4c4ab5d7467bba79f1',
        })
        return page(3, 2, '星河旅人', '小岛')
      }
      assert.notEqual(body.sign, 'fdbbf9ceb6a30a4c4ab5d7467bba79f1')
      return page(3, 2, '灯塔守望者')
    },
  })
  assert.deepEqual(requested, [1, 2])
  assert.match(updated, /\/badge\/爱发电-已有3人发电-d34878\?logo=githubsponsors/)
  assert.match(updated, /赞助名单（共 3 人）/)
  assert.match(updated, /星＊＊人 · 小＊＊ · 灯＊＊者/)
  assert.doesNotMatch(updated, /fixture-|星河旅人|小岛|灯塔守望者/)
  const outside = text => text.replace(/^\[afdian-badge\]: .*$/m, '').replace(/<!-- afdian-sponsors:start -->[\s\S]*?<!-- afdian-sponsors:end -->/, '')
  assert.equal(outside(updated), outside(readme))
})

test('protects short, anonymous and untrusted names without merging distinct sponsors with the same masked name', async () => {
  const updated = await sync(readme, page(7, 1, '白色沙滩', '白色浅滩', '匿名用户', '月', '🌊', '', '<script>unsafe</script>'))
  assert.match(updated, /白＊＊滩 · 白＊＊滩 · s＊＊t · 匿名赞助者（4 人）/)
  assert.doesNotMatch(updated, /<script>|unsafe|白色/)
})

test('updates an existing badge, handles zero and is stable on repeat runs', async () => {
  const first = await sync(readme, page(1, 1, '蓝色星球'))
  assert.equal(await sync(first, page(1, 1, '蓝色星球')), first)
  const empty = await sync(first, page(0, 0))
  assert.match(empty, /已有0人发电/)
  assert.doesNotMatch(empty, /蓝＊＊球|赞助名单（共/)
  assert.equal(await sync(empty, page(0, 1)), empty)
})

test('skips the request when a secret is missing', async (t) => {
  t.mock.method(console, 'warn', () => {})
  for (const missing of [{ userId: '' }, { token: undefined }]) {
    assert.equal(await updateSponsors(readme, {
      ...credentials,
      ...missing,
      fetchImpl: () => assert.fail('unexpected request'),
    }), readme)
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
    ...[undefined, null, -1, 1.5, 'private details'].map(total => page(total, 1)),
  ]
  for (const response of responses)
    await assert.rejects(sync(readme, response), error => error.message.startsWith('Afdian') && !error.message.includes('private details'))
})

test('rejects incomplete or inconsistent pages instead of publishing a partial list', async () => {
  await assert.rejects(sync(readme, page(2, 1, '甲乙')), /incomplete/)
  await assert.rejects(sync(readme, page(2, 2, '甲乙'), page(2, 2, '甲乙')), /duplicate/)
  await assert.rejects(sync(readme, page(2, 2, '甲乙'), page(3, 2, '丙丁')), /changed/)
  await assert.rejects(sync(readme, page(2, 2, '甲乙'), new Response('', { status: 500 })), /HTTP 500 on page 2/)
})
