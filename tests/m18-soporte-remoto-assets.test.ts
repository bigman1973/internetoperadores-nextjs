import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import manifest from '../lib/soporte-remoto/manifest.json'

const root = new URL('../', import.meta.url)
const page = readFileSync(new URL('app/soporte/page.tsx', root), 'utf8')
const expected = ['SAT_IO-ANDROID.apk', 'SAT_IO-LINUX.deb', 'SAT_IO-MAC_ARM.dmg', 'SAT_IO-MAC_X86.dmg', 'SAT_IO-WIN-MSI.msi', 'SAT_IO-WIN.exe']

test('M18: hay exactamente seis originales, sin punteros LFS ni archivos vacíos', () => {
  assert.deepEqual(manifest.map(entry => entry.filename).sort(), expected)
  const files = readdirSync(new URL('public/descargas/soporte-remoto/', root)).filter(name => name.startsWith('SAT_IO-')).sort()
  assert.deepEqual(files, expected)
  for (const entry of manifest) {
    const data = readFileSync(new URL(`public/descargas/soporte-remoto/${entry.filename}`, root))
    assert.equal(data.length, entry.bytes, entry.filename)
    assert.ok(entry.bytes > 1_000_000 && entry.bytes < 100_000_000)
    assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, entry.filename)
  }
})

test('M18: todos los botones son enlaces directos del mismo dominio a los originales', () => {
  const paths = [...page.matchAll(/href="(\/descargas\/soporte-remoto\/[^"?]+)" download/g)].map(match => match[1]).sort()
  assert.deepEqual(paths, expected.map(name => `/descargas/soporte-remoto/${name}`))
  assert.doesNotMatch(page, /supabase\.co|rustdesk\.com|github\.com\/rustdesk/)
})

test('M18: descarga estática revalidable, sin caché inmutable ni proxy de instaladores', () => {
  const config = readFileSync(new URL('next.config.mjs', root), 'utf8')
  assert.match(config, /source: '\/descargas\/soporte-remoto\/:archivo\*'/)
  assert.match(config, /Content-Disposition', value: 'attachment'/)
  assert.match(config, /public, max-age=0, must-revalidate/)
  assert.match(config, /X-Content-Type-Options', value: 'nosniff'/)
})
