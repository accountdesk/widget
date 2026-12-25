import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkApiUrl,
  esc,
  intAttr,
  oneOf,
  parseApiResponse,
  parseCaptchaConfig,
  parseFileTypes,
  parseJson,
  parseSuggestResults,
  sameOriginUrl,
} from '../src/safety.ts'

test('api-url: https wird angenommen und normalisiert', () => {
  assert.equal(checkApiUrl('https://my.accountdesk.de/api'), 'https://my.accountdesk.de/api')
  assert.equal(checkApiUrl(' https://my.accountdesk.de/api/ '), 'https://my.accountdesk.de/api')
  assert.equal(checkApiUrl('HTTPS://Example.com:8443/x'), 'https://example.com:8443/x')
})

test('api-url: http nur für localhost und 127.0.0.1', () => {
  assert.equal(checkApiUrl('http://localhost:8080/api'), 'http://localhost:8080/api')
  assert.equal(checkApiUrl('http://127.0.0.1/api'), 'http://127.0.0.1/api')
  assert.equal(checkApiUrl('http://my.accountdesk.de/api'), null)
  assert.equal(checkApiUrl('http://localhost.example.com/api'), null)
  assert.equal(checkApiUrl('http://192.168.1.10/api'), null)
})

test('api-url: andere Schemata und Unsinn werden abgelehnt', () => {
  for (const bad of [
    'javascript:alert(1)',
    'data:text/plain,x',
    'ftp://example.com/api',
    'ws://localhost/api',
    '//evil.example',
    'kein url',
    '',
  ]) {
    assert.equal(checkApiUrl(bad), null, bad)
  }
})

test('api-url: Zugangsdaten in der Adresse werden abgelehnt', () => {
  assert.equal(checkApiUrl('https://user:pass@example.com/api'), null)
})

test('api-url: relative Angabe folgt dem Schema der Seite', () => {
  assert.equal(checkApiUrl('/api', 'https://shop.example/kontakt'), 'https://shop.example/api')
  assert.equal(checkApiUrl('/api', 'http://localhost:5180/'), 'http://localhost:5180/api')
  assert.equal(checkApiUrl('/api', 'http://shop.example/kontakt'), null)
  assert.equal(
    checkApiUrl('//evil.example/api', 'https://shop.example/'),
    'https://evil.example/api',
  )
})

test('esc maskiert &, <, > und "', () => {
  assert.equal(esc(`a&b<c>"d"`), 'a&amp;b&lt;c&gt;&quot;d&quot;')
})

const API = 'https://my.accountdesk.de/api'
const CAPTCHA = {
  endpoint: 'https://cap.accountdesk.de/abc/',
  required: true,
  script_url: 'https://my.accountdesk.de/libs/cap/cap.min.js',
  wasm_url: 'https://my.accountdesk.de/libs/cap/cap_wasm_bg.wasm',
  hashwx_url: 'https://my.accountdesk.de/libs/cap/hashwx.wasm',
}

test('Captcha-Dateien: nur vom Ursprung der api-url', () => {
  assert.equal(sameOriginUrl(CAPTCHA.script_url, API), CAPTCHA.script_url)
  assert.equal(sameOriginUrl('/libs/cap/cap.min.js', API), CAPTCHA.script_url)
  for (const bad of [
    'https://angreifer.example/x.js',
    '//angreifer.example/x.js',
    'http://my.accountdesk.de/libs/cap/cap.min.js',
    'https://my.accountdesk.de:8443/x.js',
    'https://my.accountdesk.de.angreifer.example/x.js',
    'https://my.accountdesk.de@angreifer.example/x.js',
    'https://user:pass@my.accountdesk.de/x.js',
    'data:text/javascript,alert(1)',
    'blob:https://my.accountdesk.de/1',
    'javascript:alert(1)',
    '',
    null,
    { toString: () => CAPTCHA.script_url },
  ]) {
    const result = sameOriginUrl(bad, API)
    assert.equal(result, null, String(bad))
  }
})

test('Captcha-Einstellungen: übernommen, nicht eingerichtet, abgelehnt', () => {
  const { required: _required, ...expected } = CAPTCHA
  assert.deepEqual(parseCaptchaConfig({ captcha: CAPTCHA }, API), expected)
  for (const none of [null, 'x', {}, { captcha: null }, { captcha: { endpoint: '' } }]) {
    assert.equal(parseCaptchaConfig(none, API), null)
  }
  for (const field of ['script_url', 'wasm_url', 'hashwx_url', 'endpoint']) {
    const captcha = { ...CAPTCHA, [field]: 'http://angreifer.example/x' }
    assert.equal(parseCaptchaConfig({ captcha }, API), 'rejected', field)
  }
})

test('Zahlen aus Attributen: unbrauchbar → Standard, zu groß → Obergrenze', () => {
  for (const bad of [null, '', 'abc', 'NaN', '-1', '0']) assert.equal(intAttr(bad, 5, 1, 20), 5)
  assert.equal(intAttr('3', 5, 1, 20), 3)
  assert.equal(intAttr('10MB', 5, 1, 25), 10)
  assert.equal(intAttr('99999', 5, 1, 20), 20)
})

test('Auswahl-Attribute: unbekannter Wert → Standard', () => {
  assert.equal(oneOf('modal', ['floating', 'inline', 'modal']), 'modal')
  assert.equal(oneOf('quatsch', ['floating', 'inline', 'modal']), 'floating')
  assert.equal(oneOf(null, ['floating', 'inline', 'modal']), 'floating')
})

test('allowed-file-types: nur Endungen und MIME-Typen', () => {
  assert.deepEqual(parseFileTypes('.pdf, image/*,application/vnd.ms-excel'), [
    '.pdf',
    'image/*',
    'application/vnd.ms-excel',
  ])
  assert.deepEqual(parseFileTypes('.pdf,.png"><img src=x onerror=alert(1)>'), ['.pdf'])
  assert.deepEqual(parseFileTypes(''), [])
  assert.ok(parseFileTypes(null).includes('.docx'))
  // Nur Unbrauchbares darf die Einschränkung nicht aufheben
  assert.deepEqual(parseFileTypes('"><x>'), parseFileTypes(null))
})

test('Antwort des Servers: unerwartete Typen ergeben nie einen Absturz', () => {
  assert.equal(parseJson('<html>502</html>'), null)
  assert.equal(parseApiResponse(parseJson('{"error":"Nein"}')).error, 'Nein')
  assert.deepEqual({ ...parseApiResponse({ success: true, ticket_id: '42' }) }.ticket_id, 42)
  assert.equal(parseApiResponse({ error: 'Nein', code: 'x', retry_after: 90 }).error, 'Nein')
  assert.equal(parseApiResponse({ error: { message: 'Innen', code: 500 } }).error, 'Innen')
  for (const odd of [
    null,
    'x',
    [],
    7,
    { error: 7 },
    { error: {} },
    { code: {}, retry_after: 'x' },
  ]) {
    const result = parseApiResponse(odd)
    assert.equal(result.success, false)
    assert.equal(result.error, undefined)
    assert.equal(result.code, undefined)
    assert.equal(result.retry_after, undefined)
  }
})

test('Artikelvorschläge: nur Text, Links nur http(s)', () => {
  const ok = { repo_name: 'Hilfe', path: 'a.md', snippet: 'x', url: 'https://a.example/' }
  assert.deepEqual(parseSuggestResults({ suggest_aa: [ok] }), [ok])
  assert.deepEqual(
    parseSuggestResults({
      suggest_aa: [
        null,
        'x',
        { repo_name: 1, path: 'a' },
        { ...ok, snippet: null, url: 'javascript:1' },
      ],
    }),
    [{ ...ok, snippet: '', url: '' }],
  )
  for (const odd of [null, {}, { suggest_aa: 'x' }]) assert.deepEqual(parseSuggestResults(odd), [])
})
