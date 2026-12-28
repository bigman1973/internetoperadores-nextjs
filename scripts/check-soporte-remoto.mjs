import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

// Solo lectura. Uso: node scripts/check-soporte-remoto.mjs BASE [--sha256] [--output=RUTA]
const args = process.argv.slice(2)
const base = new URL(args.find(arg => !arg.startsWith('--')) ?? 'http://localhost:3000')
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw new Error('BASE no válida')
const hashContent = args.includes('--sha256')
const output = args.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
const manifest = JSON.parse(await readFile(new URL('../lib/soporte-remoto/manifest.json', import.meta.url), 'utf8'))
const report = { checkedAt: new Date().toISOString(), base: base.origin, page: null, files: [], ok: false }
const stageAuth = process.env.SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION
const ownedPreview = base.origin === 'https://staging.internetoperadores.com'
  || (base.protocol === 'https:' && !base.port && /^internetoperadores-nextjs-[a-z0-9-]+-internet-operadores\.vercel\.app$/.test(base.hostname))
if (stageAuth && (!ownedPreview || !/^Basic [A-Za-z0-9+/]+={0,2}$/.test(stageAuth) || stageAuth.length > 1024)) {
  throw new Error('Credencial Stage fuera de dominio autorizado o mal formada')
}
const request = (url, method) => fetch(url, { method, redirect: 'manual', headers: {
  'accept-encoding': 'identity', 'cache-control': 'no-cache', ...(stageAuth ? { Authorization: stageAuth } : {}),
}, signal: AbortSignal.timeout(90_000) })
try {
  const page = await request(new URL('/soporte', base), 'GET')
  const html = await page.text()
  report.page = { status: page.status, sameDomainLinks: manifest.every(entry => html.includes(`href="/descargas/soporte-remoto/${entry.filename}"`)), obsoleteSupabase: html.includes('gjdfjawxpneglbivplfs.supabase.co') }
  for (const entry of manifest) {
    const url = new URL(`/descargas/soporte-remoto/${entry.filename}`, base)
    const item = { filename: entry.filename, expectedBytes: entry.bytes, expectedSha256: entry.sha256, status: null, bytes: null, ok: false }
    try {
      const head = await request(url, 'HEAD')
      item.status = head.status
      item.bytes = Number(head.headers.get('content-length'))
      item.type = head.headers.get('content-type')
      item.disposition = head.headers.get('content-disposition')
      item.ok = head.status === 200 && item.bytes === entry.bytes && !item.type?.includes('text/html') && item.disposition?.includes('attachment') === true
      if (hashContent && item.ok) {
        const response = await request(url, 'GET')
        const digest = createHash('sha256')
        let bytes = 0
        if (response.status !== 200 || !response.body) throw new Error(`GET HTTP ${response.status}`)
        for await (const chunk of response.body) { bytes += chunk.length; digest.update(chunk) }
        item.downloadBytes = bytes
        item.actualSha256 = digest.digest('hex')
        item.ok = bytes === entry.bytes && item.actualSha256 === entry.sha256
      }
    } catch { item.ok = false; item.error = 'No se pudo comprobar la descarga' }
    report.files.push(item)
    console.log(`${item.ok ? 'OK' : 'FAIL'} ${entry.filename}: HEAD ${item.status}, ${item.bytes}/${entry.bytes} bytes${item.actualSha256 ? `, SHA256 ${item.actualSha256}` : ''}`)
  }
  report.ok = report.page.status === 200 && report.page.sameDomainLinks && !report.page.obsoleteSupabase && report.files.length === 6 && report.files.every(file => file.ok)
} catch { report.error = 'No se pudo comprobar /soporte'; report.ok = false }
if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n')
console.log(`M18: ${report.ok ? 'PASS' : 'FAIL'}; hash de contenido remoto: ${hashContent ? 'solicitado' : 'no solicitado'}`)
process.exitCode = report.ok ? 0 : 1
