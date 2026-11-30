import assert from 'node:assert/strict'
import test, { beforeEach, after } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as guard from '../lib/area4/crm-isp-manda'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as requestPolicy from '../lib/area4/request-policy'
import * as staging from '../lib/area4/crm-staging-import'
import * as audit from '../lib/area4/audit'

const stage = { AREA4_OWNER_USER_ID: '3', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:9/io_staging_finanzas', FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0' }
const saved = { ...process.env }
function environment(change: Record<string, string> = {}) { Object.assign(process.env, stage, change) }
let token: any, principal: any, entries: any[], readCount: number, confirmCount: number, owner: any
const db = { usuarioAdmin: { findUnique: async () => principal }, $transaction: async (fn: any) => fn({ auditoriaPermisosArea4: { create: async ({data}: any) => { entries.push(data); return data } } }) }
const hash = 'a'.repeat(64)
const body = JSON.stringify({ confirmacion: 'CONFIRMAR_ISP_MANDA', hashEsperado: hash })
const req = (method = 'GET', content?: string, suffix = '', custom: Record<string, string> = {}) => new NextRequest(`https://staging.example.test${guard.ISP_MANDA_API}${suffix}`, {
  method, headers: { origin: 'https://staging.example.test', 'sec-fetch-site': 'same-origin', ...(content ? { 'content-type': 'application/json' } : {}), ...custom }, ...(content ? { body: content } : {}) })
function load(path: string, extra: Record<string, unknown> = {}, suffix = '') {
  const module = { exports: {} as any }
  const code = ts.transpileModule(readFileSync(path, 'utf8') + suffix, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, process, console: { error() {} }, Request, Response, Headers, URL, TextDecoder, Buffer,
    require(name: string) {
      if (name in extra) return extra[name]
      const map: Record<string, unknown> = { 'next/server': { NextRequest, NextResponse }, '@/lib/prisma': { default: db },
        'next-auth/jwt': { getToken: async () => token }, '@/lib/area4/section-registry': registry,
        '@/lib/area4/policy': policy, '@/lib/area4/request-policy': requestPolicy,
        '@/lib/area4/crm-isp-manda': guard, '@/lib/area4/crm-staging-import': staging, '@/lib/area4/audit': audit }
      if (name in map) return map[name]
      if (name.startsWith('./lib/')) return {} // Unrelated imports are not invoked by the isolated Area4 boundary.
      throw Error(`Dependencia inesperada: ${name}`)
    } })
  return module.exports
}
const boundary = load('proxy.js', {}, '\nmodule.exports.boundary = area4RegisteredAdminApiBoundary;').boundary
class ErrorReglaIspManda extends Error { constructor(public codigo: string, public status = 409) { super(codigo) } }
const routes = load('app/api/admin/crm/isp/regla-isp-manda/route.ts', {
  '@/lib/area4/live-admin': { requireArea4Owner: async () => owner },
  '@/lib/area1-isp-manda': { ErrorReglaIspManda, simularReglaIspManda: async () => { readCount++; return { hash, acciones: [], decisiones: [], resumen: {}, avisos: [] } },
    confirmarReglaIspManda: async (_: any, input: any) => { confirmCount++; if (input.hashEsperado !== hash) throw new ErrorReglaIspManda('HASH_DISTINTO'); return { ok: true } } },
})
beforeEach(() => { environment(); token = { id: '3', userType: 'admin' }; principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }; entries = []; readCount = confirmCount = 0;
  owner = { ok: true, principal, session: { user: { id: '3', email: 'synthetic@example.test', userType: 'admin' } } } })
after(() => { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved) })
test('registro V/C nuevo y pendiente, nunca baseline', () => { const m = registry.area4RegisteredSurface(guard.ISP_MANDA_API, 'api')!; assert.equal(m.baseline, false); assert.equal(m.section.key, 'crm-isp'); assert.deepEqual(m.surface.actions, ['V', 'C']); assert.ok(requestPolicy.area4RequestCapabilities({ path: guard.ISP_MANDA_API, method: 'POST' }).includes('confirmar')) })
test('staging aislado únicamente; Production y readonly dominan todos los flags', () => {
  assert.equal(guard.ispMandaStagingEnabled(stage), true)
  for (const changes of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { DATABASE_URL: 'postgresql://postgres@127.0.0.1:9/railway' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { IO_PRODUCTION_READ_ONLY: '1' }]) assert.equal(guard.ispMandaStagingEnabled({ ...stage, ...changes }), false)
})
test('GET nativo sin Origin permitido sólo con HTTPS y same-origin', () => { const r = req(); r.headers.delete('origin'); assert.equal(guard.ispMandaOriginAllowed(r), true); r.headers.delete('sec-fetch-site'); assert.equal(guard.ispMandaOriginAllowed(r), false); assert.equal(guard.ispMandaOriginAllowed(req('POST', body, '', { origin: 'https://other.example.test' })), false) })
test('rutas exactas, no query, hash, NextAction ni métodos vecinos', () => { for (const suffix of ['?x=1', '#x', '/']) assert.equal(guard.ispMandaSurface(req('GET', undefined, suffix)), false); assert.equal(guard.ispMandaSurface(req('GET', undefined, '', { 'next-action': 'x' })), false); assert.equal(guard.ispMandaSurface(req('HEAD')), false) })
test('JSON cerrado acepta ambas ordenaciones sin consumir original', async () => { for (const text of [body, JSON.stringify({ hashEsperado: hash, confirmacion: 'CONFIRMAR_ISP_MANDA' })]) { const r = req('POST', text); assert.equal((await guard.readIspMandaCommand(r)).body?.hashEsperado, hash); assert.equal(r.bodyUsed, false); assert.equal(await r.text(), text) } })
test('JSON rechaza duplicados, selectores, escapes, errores UTF8 y límites', async () => {
  for (const text of ['{}', '[]', body.replace('CONFIRMAR_ISP_MANDA', 'CONFIRMAR_BLOQUE'), body.replace(/}$/, ',"id":"x"}'), body.replace(/}$/, ',"hashEsperado":"' + hash + '"}'), body.replace('confirmacion', 'confirm\\u0061cion')]) assert.equal((await guard.readIspMandaCommand(req('POST', text))).errorStatus, 400)
  assert.equal((await guard.readIspMandaCommand(req('POST', body, '', { 'content-type': 'text/plain' }))).errorStatus, 415)
  assert.equal((await guard.readIspMandaCommand(req('POST', ' '.repeat(16385)))).errorStatus, 413)
  const invalid = new Request('https://staging.example.test', { method: 'POST', body: new Uint8Array([255]), headers: { 'content-type': 'application/json' } })
  assert.equal((await guard.readIspMandaCommand(invalid)).errorStatus, 400)
})
test('frontera real: GET owner continúa sin escribir; POST exige C y conserva cuerpo', async () => { assert.equal(await boundary(req()), null); assert.equal(entries.length, 0); const r = req('POST', body); assert.equal(await boundary(r), null); assert.equal(entries.length, 1); assert.equal(entries[0].despues.resultado, 'INTENTO'); assert.equal(await r.text(), body) })
test('frontera real: todos los roles ajenos, inactivo y actuación incluso falsy bloqueados', async () => { for (const rol of ['GERENTE', 'CONTABILIDAD', 'COMERCIAL', 'EMPLEADO', 'DRAxton']) { principal.rol = rol; assert.equal((await boundary(req())).status, 403) }; principal.rol = 'SUPER_ADMIN'; principal.activo = false; assert.equal((await boundary(req())).status, 401); principal.activo = true; for (const acting of [false, 0, '', {}]) { token.impersonation = acting; assert.equal((await boundary(req())).status, 403) }; assert.equal(entries.length, 0) })
test('frontera real: Production cerrada antes del escape owner incluso con flags existentes', async () => { environment({ VERCEL_ENV: 'production', AREA1_IMPORTACIONES_PRODUCCION: '1', AREA1_VINCULOS_BLOQUE_PRODUCCION: '1' }); for (const method of ['GET', 'POST']) assert.equal((await boundary(req(method, method === 'POST' ? body : undefined))).status, 404); assert.equal(entries.length, 0) })
test('ruta real: Production sin I/O de negocio; GET staging devuelve plan no-store', async () => { environment({ VERCEL_ENV: 'production' }); assert.equal((await routes.GET(req())).status, 404); assert.equal((await routes.POST(req('POST', body))).status, 404); assert.equal(readCount + confirmCount, 0); environment(); const response = await routes.GET(req()); assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /private.*no-store/); assert.equal((await response.json()).plan.hash, hash) })
test('ruta real: body incorrecto y actuación explícita no ejecutan confirmador; hash cambiante 409', async () => { owner.session.impersonation = false; assert.equal((await routes.POST(req('POST', body))).status, 403); delete owner.session.impersonation; assert.equal((await routes.POST(req('POST', '{}'))).status, 400); assert.equal(confirmCount, 0); const response = await routes.POST(req('POST', body.replace(hash, 'b'.repeat(64)))); assert.equal(response.status, 409); assert.equal((await response.json()).codigo, 'HASH_DISTINTO') })
