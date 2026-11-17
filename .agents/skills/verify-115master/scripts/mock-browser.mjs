#!/usr/bin/env node
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'

const [command, address, outputDir, ...extra] = process.argv.slice(2)
const validCommand = (command === 'doctor' && !outputDir) || (command === 'browse' && outputDir)
if (!validCommand || !address || extra.length)
  throw new Error('用法：mock-browser.mjs doctor URL 或 mock-browser.mjs browse URL OUTPUT_DIR')

const url = new URL(address)
assert.match(url.origin, /^http:\/\/127\.0\.0\.1:\d+$/, '本地演示须使用 IPv4 回环地址及端口')
const { origin } = url
const require = createRequire(new URL('../../../../apps/monkey/package.json', import.meta.url))
const { chromium } = require('playwright')

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
})

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.setDefaultNavigationTimeout(20_000)
  const response = await page.goto(origin, { waitUntil: 'domcontentloaded' })
  assert.equal(response?.status(), 200)
  await page.waitForURL(`${origin}/#/drive/0`)

  const files = page.getByRole('list', { name: '文件列表', exact: true })
  const welcome = files.getByRole('link', { name: '欢迎使用本地演示.txt', exact: true })
  await welcome.waitFor()
  assert.equal(new URL(await welcome.getAttribute('href'), origin).href, `${origin}/mock-assets/readme.txt`)
  console.log(`已打开 ${page.url()}，文件列表显示欢迎使用本地演示.txt`)

  if (command === 'browse') {
    await page.screenshot({ path: join(outputDir, 'browse-root.png') })
    await files.getByRole('link', { name: '图片', exact: true }).click()
    await page.waitForURL(`${origin}/#/drive/101`)
    const image = files.getByText('演示图片.svg', { exact: true })
    await image.waitFor()
    await welcome.waitFor({ state: 'hidden' })
    console.log(`点击图片后到达 ${page.url()}，文件列表显示演示图片.svg`)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await image.waitFor()
    assert.equal(page.url(), `${origin}/#/drive/101`)
    await page.screenshot({ path: join(outputDir, 'browse-images.png') })
    await writeFile(join(outputDir, 'browse-images.aria.txt'), await files.ariaSnapshot())
    console.log('刷新目录深链后仍显示演示图片.svg')
    await page.getByRole('link', { name: '全部文件', exact: true }).click()
    await page.waitForURL(`${origin}/#/drive`)
    await welcome.waitFor()
    console.log(`点击全部文件后回到 ${page.url()}，文件列表再次显示欢迎使用本地演示.txt`)
  }
}
finally {
  await browser.close()
}
