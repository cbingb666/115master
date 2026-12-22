import { Buffer } from 'node:buffer'
import {
  decodeNfoDocument,
  parseJavBusHtml,
  parseJavDBHtml,
  parseJavDBSearchDetailUrl,
  parseNfo,
} from '@115master/movie-source'
import { describe, expect, it } from 'vitest'
import { createNodeHtmlParser, createNodeXmlParser } from './parsers.ts'

describe('node HTML/XML parsers', () => {
  it('runs in pure Node without global DOMParser or window', () => {
    expect('DOMParser' in globalThis).toBe(false)
    expect('window' in globalThis).toBe(false)
    expect('document' in globalThis).toBe(false)
  })

  it('parses JavBus and JavDB HTML documents with createNodeHtmlParser', () => {
    const parseHtml = createNodeHtmlParser()

    const javBusHtml = `<!doctype html><html><body>
      <div class="container">
        <h3>SSIS-001 Sample Node Movie</h3>
        <div class="row movie">
          <div class="col-md-9 screencap">
            <a class="bigImage"><img src="/pics/cover/ssis001_b.jpg" /></a>
          </div>
          <div class="col-md-3 info">
            <p><span class="header">識別碼:</span> <span>SSIS-001</span></p>
            <p><span class="header">發行日期:</span> 2024-03-15</p>
            <p><span class="header">長度:</span> 120分鐘</p>
            <p class="header">類別:</p>
            <p><span><a href="/genre/1">剧情</a></span></p>
          </div>
        </div>
      </div>
    </body></html>`

    const javBus = parseJavBusHtml(javBusHtml, {
      baseUrl: 'https://www.javbus.com',
      detailUrl: 'https://www.javbus.com/SSIS-001',
      expectedCode: 'SSIS-001',
      parseHtml,
    })
    expect(javBus?.movie.title).toBe('Sample Node Movie')
    expect(javBus?.movie.premiered).toBe('2024-03-15')
    expect(javBus?.movie.runtime).toBe(120)
    expect(javBus?.movie.genres?.[0]?.name).toBe('剧情')

    const javDbSearchHtml = `<div class="movie-list">
      <div class="item">
        <a href="/v/abc123">
          <div class="video-title"><strong>SSIS-001</strong> Sample</div>
        </a>
      </div>
    </div>`
    const detailUrl = parseJavDBSearchDetailUrl(javDbSearchHtml, {
      baseUrl: 'https://javdb.com',
      strict: true,
      expectedCode: 'SSIS-001',
      parseHtml,
    })
    expect(detailUrl).toBe('https://javdb.com/v/abc123')

    const javDbDetailHtml = `<!doctype html><html><body>
      <h2 class="title"><strong class="current-title">SSIS-001 JavDB Title</strong></h2>
      <img class="video-cover" src="https://c0.jdbstatic.com/covers/ab/abc123.jpg" />
      <div class="panel-block"><strong>番號:</strong><span class="value">SSIS-001</span></div>
      <div class="panel-block"><strong>日期:</strong><span class="value">2024-03-15</span></div>
      <div class="panel-block"><strong>時長:</strong><span class="value">120 分鍾</span></div>
    </body></html>`
    const javDb = parseJavDBHtml(javDbDetailHtml, {
      baseUrl: 'https://javdb.com',
      detailUrl: 'https://javdb.com/v/abc123',
      expectedCode: 'SSIS-001',
      parseHtml,
    })
    expect(javDb.movie.title).toBe('JavDB Title')
    expect(javDb.movie.year).toBe('2024')
    expect(javDb.movie.runtime).toBe(120)
  })

  it('decodes UTF-8, GBK, and Shift-JIS NFO XML via decodeNfoDocument + createNodeXmlParser', async () => {
    const parseXml = createNodeXmlParser()

    const utf8Bytes = new TextEncoder().encode(
      '<?xml version="1.0" encoding="UTF-8"?><movie><title>沙丘2</title><year>2024</year><uniqueid type="tmdb" default="true">693134</uniqueid><plot><![CDATA[Arrakis <desert> & spice]]></plot></movie>',
    )
    const utf8Doc = await decodeNfoDocument(utf8Bytes, 'text/xml', { parseXml })
    expect(utf8Doc.movie?.title).toBe('沙丘2')
    expect(utf8Doc.movie?.year).toBe('2024')
    expect(utf8Doc.movie?.plot).toBe('Arrakis <desert> & spice')
    expect(utf8Doc.movie?.uniqueIds).toEqual([{ type: 'tmdb', value: '693134', default: true }])

    const gbkBytes = Uint8Array.from([
      ...Buffer.from('<?xml version="1.0" encoding="GBK"?><movie><title>', 'ascii'),
      0xC7,
      0xA7,
      0xD3,
      0xEB,
      0xC7,
      0xA7,
      0xD1,
      0xB0,
      ...Buffer.from('</title><year>2001</year></movie>', 'ascii'),
    ])
    const gbkDoc = await decodeNfoDocument(gbkBytes, 'text/xml', { parseXml })
    expect(gbkDoc.movie?.title).toBe('千与千寻')
    expect(gbkDoc.movie?.year).toBe('2001')

    const sjisBytes = Uint8Array.from([
      ...Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><movie><title>', 'ascii'),
      0x90,
      0xE7,
      0x82,
      0xC6,
      0x90,
      0xE7,
      0x90,
      0x71,
      ...Buffer.from('</title><year>2001</year></movie>', 'ascii'),
    ])
    const sjisDoc = await decodeNfoDocument(sjisBytes, 'text/xml', { parseXml })
    expect(sjisDoc.movie?.title).toBe('千と千尋')
    expect(sjisDoc.movie?.year).toBe('2001')
  })

  it('returns parsererror document for malformed or empty XML', () => {
    const parseXml = createNodeXmlParser()

    for (const invalid of [
      '',
      'plain text',
      '<movie><title>unclosed',
      '<movie><title>mismatch</wrong></movie>',
      '<movie/><extra/>',
    ]) {
      const doc = parseXml(invalid)
      expect(doc.querySelector('parsererror')).not.toBeNull()
      expect(parseNfo(invalid, parseXml).movie).toBeUndefined()
    }
  })
})
