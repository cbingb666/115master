import assert from 'node:assert/strict'
import { scanVideoFolder } from './verifyLibrary.mjs'

const movie = 'douban:mock_multi_format'
const local = 'douban:mock_local_demo'
const orbital = 'douban:mock_orbital_chronicle'
const interstellar = 'douban:mock_interstellar'
const liquid = 'douban:mock_liquid_spectrum'

const choices = [
  { field: 'director', name: '陈知远', value: '陈知远', films: [movie, local] },
  { field: 'director', name: '许澄', value: '许澄', films: [movie, orbital] },
  { field: 'actor', name: '周野', value: 'name:周野', films: [movie, local, interstellar] },
  { field: 'actor', name: '林栖', value: 'name:林栖', films: [movie, local, interstellar, liquid] },
  { field: 'genre', name: '实验', films: [movie] },
]

async function verifyDetailLink(control, phone) {
  const read = () => control.evaluate((el) => {
    const label = el.querySelector('.lib-dt-text-label')
    const style = getComputedStyle(label)
    const { x, y, width, height } = el.getBoundingClientRect()
    return {
      x,
      y,
      width,
      height,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      color: style.color,
      background: getComputedStyle(el).backgroundColor,
      line: style.textDecorationLine,
      thickness: style.textDecorationThickness,
      offset: style.textUnderlineOffset,
    }
  })
  const before = await read()
  assert.equal(before.background, 'rgba(0, 0, 0, 0)')
  assert.equal(before.line, 'none')
  assert.equal(before.fontSize, phone ? '13px' : '14px')
  assert.equal(before.fontWeight, '400')
  if (phone) {
    assert.ok(before.width >= 44 && before.height >= 44)
    return
  }
  await control.hover()
  assert.deepEqual(await read(), { ...before, line: 'underline', thickness: '1px', offset: '3px' })
}

async function verifyCredits(page, origin, phone, capture) {
  const device = phone ? 'phone' : 'desktop'
  const activate = locator => phone ? locator.tap() : locator.click()
  const detail = page.locator('[data-app-film-detail]')
  const cards = page.locator('[data-app-lib-result-grid] .lib-pcard[data-film]')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(origin)
  if (phone)
    await activate(page.getByRole('button', { name: '打开菜单', exact: true }))
  const menu = phone ? page.getByRole('dialog', { name: '导航菜单', exact: true }) : page
  await activate(menu.getByRole('navigation', { name: '影库', exact: true }).getByRole('link', { name: /^影库/ }))
  await page.waitForURL(/#\/library/)
  const panel = page.locator('[data-media-library-panel]')
  if (new URLSearchParams(new URL(page.url()).hash.split('?')[1]).has('panel'))
    await activate(panel.locator('[data-ml-close-btn]'))
  await activate(page.locator(`#rail-all [data-action="open-film"][data-film="${movie}"]`))
  await detail.getByRole('heading', { name: '多格式演示' }).waitFor()
  const detailUrl = page.url()
  await verifyDetailLink(detail.getByRole('link', { name: '实验', exact: true }), phone)
  await verifyDetailLink(detail.getByRole('link', { name: '陈知远', exact: true }), phone)
  await capture?.(`film-credits-${device}-detail`, page)

  for (const { field, name, value, films } of choices) {
    const control = detail.getByRole('link', { name, exact: true })
    await activate(control)
    await page.waitForURL((url) => {
      const queryStart = url.hash.indexOf('?')
      const params = new URLSearchParams(url.hash.slice(queryStart + 1))
      return url.hash.startsWith('#/library?') && params.get('cat') === 'movie'
        && (field === 'genre' ? params.get('genre') === name : params.get('refine') === JSON.stringify({ [field]: [value] }))
    })
    await cards.first().waitFor()
    assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.film).sort()), [...films].sort(), name)
    const back = page.getByRole('button', { name: '返回影片详情' })
    if (name === '陈知远') {
      await capture?.(`film-credits-${device}-results`, page)
      await activate(cards.locator(`[data-film="${local}"][data-action="open-film"]`))
      await detail.getByRole('heading', { name: '本地演示' }).waitFor()
      await activate(page.getByRole('button', { name: '返回影库', exact: true }))
      await cards.first().waitFor()
      assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.film).sort()), [...films].sort())
    }
    if (field === 'genre')
      await page.goBack()
    else
      await activate(back)
    await page.waitForURL(detailUrl)
    await page.waitForFunction(name => document.activeElement?.textContent.trim() === name, name)
  }
}

export async function verifyFilmCredits(page, origin, capture) {
  await scanVideoFolder(page, `${origin}/#/library`)
  const storageState = await page.context().storageState({ indexedDB: true })
  await verifyCredits(page, origin, false, capture)

  const context = await page.context().browser().newContext({
    storageState,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await verifyCredits(await context.newPage(), origin, true, capture)
  }
  finally {
    await context.close()
  }
}
