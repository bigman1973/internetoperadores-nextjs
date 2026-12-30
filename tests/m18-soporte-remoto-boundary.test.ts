import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import * as boundary from '../lib/soporte-remoto/boundary'

const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', M18_CRON_SECRET: 'only-synthetic-secret-123' }
const endpoint = 'https://staging.internetoperadores.com/api/cron/soporte-remoto-check'
const request = (url = endpoint, method = 'GET', headers: Record<string, string> = {}) => new Request(url, { method, headers })

test('M18: sólo GET exacto, host Stage canónico y entorno Stage escrito en servidor', () => {
  assert.equal(boundary.supportDownloadRequestAllowed(request(), env), true)
  for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'fix/m18-soporte-remoto' }, { FINANCE_STAGING_SANDBOX: '0' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) {
    assert.equal(boundary.supportDownloadRequestAllowed(request(), { ...env, ...patch }), false)
  }
  for (const url of [endpoint + '/otra', endpoint + '?url=https://evil.test', endpoint.replace('https:', 'http:'), endpoint.replace('staging.', 'www.'), endpoint.replace('staging.internetoperadores.com', 'staging.internetoperadores.com.evil.test')]) {
    assert.equal(boundary.supportDownloadRequestAllowed(request(url), env), false, url)
  }
  for (const method of ['POST', 'HEAD', 'OPTIONS', 'DELETE']) assert.equal(boundary.supportDownloadRequestAllowed(request(endpoint, method), env), false)
  for (const name of ['x-io-acting-session', 'x-io-impersonation-context', 'next-action']) {
    assert.equal(boundary.supportDownloadRequestAllowed(request(endpoint, 'GET', { [name]: 'synthetic' }), env), false)
  }
})

const source = readFileSync(new URL('../app/api/cron/soporte-remoto-check/route.ts', import.meta.url), 'utf8')
function handler(runtime: Record<string, string | undefined>) {
  let calls = 0
  let imports = 0
  const module = { exports: {} as { GET: (request: Request) => Promise<Response> } }
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  vm.runInNewContext(output, {
    module, exports: module.exports, Buffer, process: { env: runtime },
    require(name: string) {
      if (name === 'next/server') return { NextResponse }
      if (name === 'node:crypto') return { timingSafeEqual }
      if (name === '@/lib/soporte-remoto/boundary') return { supportDownloadRequestAllowed: (r: Request) => boundary.supportDownloadRequestAllowed(r, runtime) }
      if (name === '@/lib/soporte-remoto/store') {
        imports++
        return { executeSupportDownloadMonitor: async () => { calls++; return { ok: true, mailStatus: 'NOT_NEEDED' } } }
      }
      throw new Error('Import no autorizado')
    },
  })
  return { get: module.exports.GET, calls: () => calls, imports: () => imports }
}

test('M18: sin secreto, Bearer incorrecto, producción y Preview vecina no importan el ejecutor', async () => {
  for (const runtime of [{ ...env, M18_CRON_SECRET: undefined }, { ...env, VERCEL_ENV: 'production' }, { ...env, FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { ...env, VERCEL_GIT_COMMIT_REF: 'fix/m18-soporte-remoto' }]) {
    const h = handler(runtime)
    assert.ok([401, 404].includes((await h.get(request(endpoint, 'GET', { authorization: `Bearer ${env.M18_CRON_SECRET}` }))).status))
    assert.equal(h.calls(), 0)
    assert.equal(h.imports(), 0)
  }
  const h = handler(env)
  for (const authorization of ['', 'Bearer wrong', 'Bearer only-synthetic-secret-124']) {
    assert.equal((await h.get(request(endpoint, 'GET', { authorization }))).status, 401)
    assert.equal(h.calls(), 0)
    assert.equal(h.imports(), 0)
  }
  assert.equal((await h.get(request(endpoint, 'GET', { authorization: `Bearer ${env.M18_CRON_SECRET}` }))).status, 200)
  assert.equal(h.calls(), 1)
  assert.equal(h.imports(), 1)
})

test('M18 GET: secretos global/Rentabilidad/legacy no autorizan sin M18 ni con M18 inválido antes del import', async () => {
  const keys = ['CRON_SECRET', 'RENTABILIDAD_CRON_SECRET', 'RENTABILIDAD_STAGING_CRON_SECRET', 'M18_STAGING_CRON_SECRET', 'M18_PRODUCTION_CRON_SECRET']
  for (const key of keys) {
    for (const own of [undefined, '', 'short', env.M18_CRON_SECRET + '\r', env.M18_CRON_SECRET + '\n']) {
      const h = handler({ ...env, M18_CRON_SECRET: own, [key]: env.M18_CRON_SECRET })
      const reply = await h.get(request(endpoint, 'GET', { authorization: `Bearer ${env.M18_CRON_SECRET}` }))
      assert.equal(reply.status, 401, key)
      assert.deepEqual(await reply.json(), { code: 'CHECK_UNAUTHORIZED' })
      assert.equal(reply.headers.get('Cache-Control'), 'private, no-store')
      assert.equal(h.imports(), 0)
      assert.equal(h.calls(), 0)
    }
    const h = handler({ ...env, [key]: env.M18_CRON_SECRET + 'x' })
    assert.equal((await h.get(request(endpoint, 'GET', { authorization: `Bearer ${env.M18_CRON_SECRET}x` }))).status, 401, key)
    assert.equal(h.imports(), 0)
    assert.equal(h.calls(), 0)
    assert.equal((await h.get(request(endpoint, 'GET', { authorization: `Bearer ${env.M18_CRON_SECRET}` }))).status, 200, key)
  }
})

test('M18: proxy conserva la ventana readonly y sólo añade una excepción de ruta exacta', () => {
  const proxy = readFileSync(new URL('../proxy.js', import.meta.url), 'utf8')
  assert.match(proxy, /const supportDownloadsAllowed = \(request\.nextUrl\.pathname === '\/api\/cron\/soporte-remoto-check'\s*\|\| request\.nextUrl\.pathname === '\/api\/cron\/soporte-remoto-test'\)/)
  assert.match(proxy, /supportDownloadRequestAllowed\(request, process\.env\) \|\| supportDownloadOperatorTestRequestAllowed\(request, process\.env\)/)
  assert.match(proxy, /!m10LocalStageAllowed && !supportDownloadsAllowed/)
  assert.match(proxy, /FINANCE_DEPLOYMENT_READ_ONLY === '1'[^]*?const blockedReadPath = path\.startsWith\('\/api\/cron\/'\)/)
  assert.match(proxy, /mutating && !allowed && !supportDownloadsAllowed/)
  assert.equal((proxy.match(/supportDownloadsAllowed/g) ?? []).length, 4)
})
