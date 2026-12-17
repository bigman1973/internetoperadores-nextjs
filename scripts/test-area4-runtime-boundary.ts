import assert from 'node:assert/strict'
import * as vinculosReview from '../lib/area4/crm-vinculos-review'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as requestPolicy from '../lib/area4/request-policy'
import { AREA4_TEMPLATES } from '../lib/area4/templates'
import * as payroll from '../lib/area4/payroll-access'
import * as m365LegacyPolicy from '../lib/m365-legacy-policy'

process.env.AREA4_OWNER_USER_ID = '3'
let principal: any = null
let token: any = null
let grants: any[] = []
let adopted = true
let dbError: any = null
let auditFailure = false
let futureSurfacePath: string | null = null
let consentCapabilities = new Set<string>()
const audit: any[] = []
// Documentary authority is independent from the Area 4 profitability ACL.
// Execute the actual permission guard with a closed synthetic runtime and SQL.
const localRequire = createRequire(import.meta.url)
const invoiceEnv: Record<string, string | undefined> = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@offline.invalid/io_staging_finanzas',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3',
}
let invoiceAllowed = false
const invoiceMod: any = { exports: {} }
vm.runInNewContext(ts.transpileModule(readFileSync('lib/rentabilidad/invoice-permissions.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: invoiceMod, exports: invoiceMod.exports, process: { env: invoiceEnv }, URL,
  require(name: string) {
    if (name === 'next/server') return { NextResponse }
    if (name === 'node:async_hooks' || name === 'zod') return localRequire(name)
    if (name === './store') return localRequire('../lib/rentabilidad/store')
    if (name === './invoice-helpers') return localRequire('../lib/rentabilidad/invoice-helpers')
    if (name === '../area4/policy') return { ...policy, configuredArea4OwnerId: () => policy.configuredArea4OwnerId(invoiceEnv) }
    throw new Error(`Unexpected documentary module ${name}`)
  },
})
const database = {
  $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
    assert.match(sql, /\bLIMIT 1$/)
    if (sql === "SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication LIMIT 1") {
      return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin' }]
    }
    assert.equal(args[0], principal?.id)
    if (sql === 'SELECT id,rol::text AS role FROM usuarios_admin WHERE id=$1 AND activo=true LIMIT 1') {
      return principal?.activo ? [{ id: principal.id, role: principal.rol }] : []
    }
    if (sql === 'SELECT allowed FROM rentabilidad_invoice_grants WHERE user_id=$1 ORDER BY version DESC LIMIT 1') return [{ allowed: invoiceAllowed }]
    throw new Error(`Unexpected documentary SQL ${sql}`)
  },
  usuarioAdmin: { findUnique: async ({ select }: any) => {
    if (dbError && select.permisosArea4Vivos) throw dbError
    if (!principal) return null
    return { ...principal, permisosArea4Vivos: adopted, permisos: grants.map(p => ({ ...p, area: { codigo: p.codigo } })) }
  } },
  $transaction: async (fn: any) => fn({ auditoriaPermisosArea4: { create: async ({ data }: any) => {
    if (auditFailure) throw new Error('AUDIT_FAILURE')
    audit.push(data)
    return data
  } } }),
}
const source = readFileSync('proxy.js', 'utf8') + '\nmodule.exports.area4Boundary = area4RegisteredAdminApiBoundary;'
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const mod: any = { exports: {} }
vm.runInNewContext(code, {
  module: mod, exports: mod.exports, process: { env: process.env }, console: { error() {} }, Headers, URL, performance, TextDecoder, JSON,
  require(name: string) {
    if (name === 'next/server') return { NextResponse }
    if (name === './lib/admin-render-surface') return {}
    if (name === './lib/finanzas/conciliar-runtime') return {}
    if (name === './lib/high-risk-api-policy') return {}
    if (name === './lib/altas/contrato-access') return {}
    if (name === './lib/m365-legacy-policy') return m365LegacyPolicy
    if (name === 'next-auth/jwt') return { getToken: async () => token }
    if (name === '@/lib/rentabilidad/invoice-permissions') return invoiceMod.exports
    if (name === '@/lib/area4/section-registry') return { ...registry, area4RegisteredSurface: (path: string, kind: 'page' | 'api') => {
      const match = registry.area4RegisteredSurface(path, kind)
      return match && path === futureSurfacePath ? { ...match, baseline: false, descriptor: `${match.descriptor}:SYNTHETIC_FUTURE_CONTRACT` } : match
    } }
    if (name === '@/lib/area4/policy') return policy
    if (name === '@/lib/area4/request-policy') return requestPolicy
    if (name === '@/lib/area4/payroll-access') return payroll
    if (name === '@/lib/area4/crm-vinculos-review') return vinculosReview
    if (name === '@/lib/area4/surface-access') return {
      readArea4SurfaceAccessUser: async () => {
        if (dbError && policy.isArea4MissingAdoptionColumn(dbError)) return null
        if (dbError) throw dbError
        return principal ? { ...principal, perfilAsignado: null, permisosArea4Vivos: adopted,
          grants: grants.map((g, i) => ({ ...g, areaId: `synthetic-area-${i}` })) } : null
      },
      validateArea4NewSurfaceConsent: async (_db: unknown, _user: unknown, _match: unknown, capability: string) => consentCapabilities.has(capability),
    }
    if (name === '@/lib/prisma') return { default: database }
    if (name === '@/lib/impersonation') return { readImpersonationClaims: () => null }
    if (name === '@/lib/area4/audit') return { appendArea4Audit: async (tx: any, input: any) => tx.auditoriaPermisosArea4.create({ data: input }) }
    throw new Error(`Unexpected module ${name}`)
  },
})
let checks = 0
async function status(path: string, method = 'GET', body?: unknown, contentType = 'application/json', raw = false) {
  const request = new NextRequest(`https://area4.example.test${path}`, {
    method, ...(body === undefined ? {} : { body: raw ? String(body) : JSON.stringify(body), headers: { 'Content-Type': contentType } }),
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const response = await Promise.race([
    mod.exports.area4Boundary(request),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('BOUNDARY_TIMEOUT_UNCONSUMED_CLONE')), 1500) }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
  // Release the untouched original branch only AFTER the boundary returns.
  // Thus this cannot hide a blocking await of clone.cancel() in the boundary.
  await request.body?.cancel()
  checks++
  return response?.status ?? 200 // 200 here means dispatch, NOT successful page rendering.
}
function set(role = 'VISOR', id = 100) {
  principal = { id, activo: true, rol: role, roles: [] }
  token = { id: String(id), userType: 'admin', role: 'SUPER_ADMIN' } // deliberately stale/misleading JWT
  adopted = true; grants = []; dbError = null; auditFailure = false
  futureSurfacePath = null; consentCapabilities = new Set()
  invoiceAllowed = false; invoiceEnv.RENTABILIDAD_ENABLED = '1'
  delete invoiceEnv.FINANCE_DEPLOYMENT_READ_ONLY
}
async function run() {
  set('VISOR')
  const invoiceStatus = (status: number) => (error: any) => error?.status === status
  assert.throws(() => invoiceMod.exports.assertInvoiceRuntime(false, { ...invoiceEnv, RENTABILIDAD_ENABLED: '0' }), invoiceStatus(404))
  assert.throws(() => invoiceMod.exports.assertInvoiceRuntime(true, { ...invoiceEnv, FINANCE_DEPLOYMENT_READ_ONLY: '1' }), invoiceStatus(403))
  assert.throws(() => invoiceMod.exports.assertInvoiceRequest(new Request('https://area4.example.test/api/admin/rentabilidad/invoices', {
    method: 'POST', headers: { origin: 'https://other.example.invalid' },
  }), true), invoiceStatus(403))
  assert.throws(() => invoiceMod.exports.assertInvoiceRequest(new Request('https://area4.example.test/api/admin/rentabilidad/invoices', {
    headers: { 'x-io-actor-id': '3' },
  })), invoiceStatus(403))
  const invoiceQuery = (sql: string, args: unknown[] = []) => database.$queryRawUnsafe(sql, ...args)
  await assert.rejects(invoiceMod.exports.invoiceLiveAccess(invoiceQuery, principal.id), invoiceStatus(403))
  invoiceAllowed = true
  assert.deepEqual(JSON.parse(JSON.stringify(await invoiceMod.exports.invoiceLiveAccess(invoiceQuery, principal.id))), {
    actorId: principal.id, canUpload: true, canManagePermissions: false,
  })
  console.log(JSON.stringify({ documentaryNativeAuthority: true, runtime403And404: true,
    requestOriginAndActingDenied: true, liveDocumentarySqlDelegation: true, databaseConnections: 0 }))
  const pages = registry.AREA4_SECTION_REGISTRY.flatMap(s => s.surfaces.filter(p => p.kind === 'page' && p.path.startsWith('/admin')).map(p => ({ ...p, area: s.areaCode })))
  for (const template of AREA4_TEMPLATES) {
    set(template.id === 'area4-gerente-operativo' ? 'GERENTE' : template.id === 'area4-contabilidad-clientes-rrhh' ? 'CONTABILIDAD' : 'VISOR')
    grants = template.permisos.map(({ areaCodigo, ...p }) => ({ codigo: areaCodigo, ...p }))
    for (const page of pages) {
      const path = page.path.replace(/\[[^\]]+\]/g, 'area4-synthetic-resource')
      const expected = page.path === '/admin'
        ? (principal.rol === 'GERENTE' || grants.some(p => p.codigo.startsWith('admin.') && p.lectura))
        // 26/11: la nueva página del bloque no hereda una plantilla previa.
        // Este fixture no tiene consentimiento de superficies NEW; debe negar.
        : registry.area4RegisteredSurface(path, 'page')?.baseline === true
          && (!payroll.area4PayrollSurface(path) || payroll.area4CanManagePayroll(principal))
          && policy.evaluateArea4Capability({ principal, grants, codigoArea: page.area, capability: 'lectura', ownerId: 3, permissionsAdopted: true })
      assert.equal(await status(path), expected ? 200 : 403, `${template.id} ${page.path}`)
    }
  }
  set('SUPER_ADMIN', 3)
  for (const page of pages) assert.equal(await status(page.path.replace(/\[[^\]]+\]/g, 'area4-synthetic-resource')), 200)
  for (const endpoint of ['servicios', 'estado-vivo', 'costes', 'incidencias', 'tasas']) assert.equal(await status(`/api/admin/sistemas/${endpoint}`), 200)
  set('GERENTE')
  grants = [{ codigo: 'admin.sistemas', lectura: true, escritura: true, confirmar: true, exportar: true }]
  assert.equal(await status('/admin/sistemas'), 403, 'Sistemas does not accept a Gerente grant')
  adopted = false
  assert.equal(await status('/api/admin/sistemas/servicios'), 403, 'Sistemas owner restriction precedes adoption')
  set('SUPER_ADMIN', 4)
  assert.equal(await status('/admin/clientes'), 403, 'secondary superadmin is not owner')
  set(); principal.activo = false
  assert.equal(await status('/api/admin/clientes'), 401)
  set(); token = null
  assert.equal(await status('/api/admin/clientes'), 401)
  set(); assert.equal(await status('/api/admin/permisos?action=usuario&usuarioId=100'), 200)
  assert.equal(await status('/api/admin/permisos?action=usuario&usuarioId=101'), 403)
  assert.equal(await status('/api/admin/permisos?action=verificar&codigo=admin.crm'), 200)
  assert.equal(await status('/api/admin/actuar-como'), 200, 'control plane delegates to its existing ledger guard')
  assert.equal(await status('/api/admin/actuar-como', 'POST', { action: 'salir' }), 200)
  assert.equal(await status('/admin/clientes'), 403, 'adopted zero grants do not fall back')
  grants = [{ codigo: 'admin.finanzas', lectura: true, escritura: true, confirmar: false, exportar: false }]
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { action: 'confirmar' }), 403)
  const manual = { action: 'confirmar_traspasos_propios_manual', idempotencyKey: '00000000-0000-4000-8000-000000000001',
    items: [{ id: 'area4-synthetic-pair', decisionHash: 'a'.repeat(64) }] }
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', manual), 403, 'manual pairs require C')
  assert.equal(await status('/api/admin/finanzas/imputacion', 'POST', { action: 'guardar-lineas' }), 403)
  assert.equal(await status('/api/admin/finanzas/imputacion', 'POST', { action: 'guardar-lineas' }, 'text/plain'), 415, 'Content-Type cannot bypass C')
  assert.equal(await status('/api/admin/finanzas/imputacion', 'POST', { action: 'guardar-lineas' }, 'multipart/form-data'), 415, 'JSON command is not a multipart upload')
  assert.equal(await status('/api/admin/finanzas/imputacion', 'POST', { action: 'editar', accion: 'guardar-lineas' }), 400, 'conflicting selectors cannot bypass C')
  assert.equal(await status('/api/admin/finanzas/imputacion', 'POST', '{broken', 'application/json', true), 400)
  const preview = { action: 'confirmar', review: { kind: 'REVIEW_PREVIEW', id: 'area4-synthetic-review', decisionHash: 'b'.repeat(64) } }
  grants[0].escritura = false
  const auditBeforePreview = audit.length
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', preview), 200, 'closed READ ONLY preview requires only V')
  assert.equal(audit.length, auditBeforePreview, 'preview does not emit confirmation intent')
  grants[0].escritura = true
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { ...preview, preview: true }), 403, 'extra keys cannot forge preview')
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { action: 'confirmar', preview: true }), 403, 'boolean preview cannot downgrade command')
  grants[0].lectura = false
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', preview), 403, 'preview still requires V')
  grants[0].lectura = true; grants[0].escritura = true
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { action: 'confirmar', padding: 'x'.repeat(17 * 1024) }), 400, 'oversize clone denies promptly without Content-Length')
  assert.equal(await status('/api/admin/finanzas/facturas-emitidas', 'POST', { facturas: Array.from({ length: 200 }, (_, i) => ({ id: `area4-test-${i}`, concepto: 'x'.repeat(180) })) }), 200, 'ordinary batch retains handler limit, not global 16KiB')
  assert.equal(await status('/api/admin/finanzas/tickets/upload', 'POST', 'synthetic-upload', 'multipart/form-data', true), 200, 'non-command uploads preserve handler guard')
  assert.equal(await status('/api/admin/finanzas/exportar-a3?action=download'), 403)
  grants[0].confirmar = true
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { action: 'confirmar' }), 200)
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', manual), 200)
  assert.equal(audit.at(-1).operacion, 'CONFIRMACION_SOLICITADA')
  assert.equal(audit.at(-1).despues.resultado, 'INTENTO')
  auditFailure = true
  assert.equal(await status('/api/admin/finanzas/conciliar', 'POST', { action: 'confirmar' }), 503)
  auditFailure = false; grants[0].exportar = true
  assert.equal(await status('/api/admin/finanzas/exportar-a3?action=download'), 200)
  dbError = { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } }
  assert.equal(await status('/admin/clientes'), 200, 'exact pre-migration compatibility')
  dbError = { code: 'P2022', meta: { column: 'other_missing_column' } }
  assert.equal(await status('/admin/clientes'), 503, 'other schema errors never authorize')
  for (const column of ['usuarios_admin.permisos_area4_vivos_backup', 'other_table.permisos_area4_vivos', 'prefix_permisos_area4_vivos']) {
    dbError = { code: 'P2022', meta: { column } }
    assert.equal(await status('/admin/clientes'), 503, 'substring and other-table P2022 cannot authorize')
  }
  dbError = { code: 'P1001' }
  assert.equal(await status('/admin/clientes'), 503)
  set('GERENTE')
  for (const path of ['/admin', '/admin/clientes', '/admin/finanzas/impuestos', '/admin/finanzas/presupuesto']) {
    assert.equal(await status(path), 403, 'Gerente with an adopted empty ACL cannot fall back to its role')
  }
  adopted = false
  assert.equal(await status('/admin/clientes'), 200, 'unadopted historical Gerente retains role compatibility')
  const fullFinance = () => [{ codigo: 'admin.finanzas', lectura: true, escritura: true, confirmar: true, exportar: true }]
  const approval = '/api/admin/finanzas/presupuesto/versiones/area4-synthetic-version/aprobar'
  for (const role of ['VISOR', 'VENTAS', 'RRHH']) {
    set(role); grants = fullFinance()
    assert.equal(await status('/admin/finanzas/impuestos'), 403, `${role}: a finance grant does not delegate taxes`)
    assert.equal(await status('/admin/finanzas/presupuesto'), 403, `${role}: a finance grant does not delegate budget`)
    adopted = false
    assert.equal(await status('/api/admin/finanzas/impuestos'), 403, `${role}: module role limit precedes adoption`)
    dbError = { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } }
    assert.equal(await status('/api/admin/finanzas/presupuesto/versiones'), 403, `${role}: schema compatibility cannot bypass module`)
  }
  for (const secondary of [false, true]) {
    set(secondary ? 'VISOR' : 'CONTABILIDAD'); principal.roles = secondary ? ['CONTABILIDAD'] : []; grants = fullFinance()
    assert.equal(await status('/admin/finanzas/impuestos'), 200, 'primary or secondary accounting reads taxes')
    assert.equal(await status('/api/admin/finanzas/impuestos/presentados'), 200)
    assert.equal(await status('/api/admin/finanzas/impuestos/presentados', 'POST', { modelo: 'synthetic' }), 403, 'accounting cannot edit despite E')
    assert.equal(await status('/api/admin/finanzas/impuestos/presentados', 'DELETE'), 403)
    assert.equal(await status('/admin/finanzas/presupuesto'), 403)
    assert.equal(await status(approval, 'POST', { confirmo: true }), 403)
    grants.push({ codigo: 'admin.finanzas.impuestos', lectura: false, escritura: false, confirmar: false, exportar: false })
    assert.equal(await status('/admin/finanzas/impuestos'), 403, 'explicit child revocation still prevails')
    adopted = false
    assert.equal(await status('/api/admin/finanzas/impuestos/presentados', 'POST', {}), 403, 'accounting read-only restriction precedes adoption')
  }
  set('GERENTE'); grants = fullFinance()
  assert.equal(await status('/admin/finanzas/impuestos'), 200)
  assert.equal(await status('/admin/finanzas/presupuesto'), 200)
  assert.equal(await status('/api/admin/finanzas/presupuesto/versiones', 'POST', {}), 200)
  assert.equal(await status(approval, 'POST', { confirmo: true }), 403, 'Gerente C grant does not delegate approval')
  grants.push({ codigo: 'admin.finanzas.presupuesto', lectura: false, escritura: false, confirmar: false, exportar: false })
  assert.equal(await status('/admin/finanzas/presupuesto'), 403)
  set('SUPER_ADMIN', 3)
  assert.equal(await status(approval, 'POST', { confirmo: true }), 200, 'canonical real owner dispatches approval; not a completed operation')
  for (const role of ['GERENTE', 'CONTABILIDAD', 'SUPER_ADMIN']) {
    set(role, role === 'SUPER_ADMIN' ? 3 : 100); grants = fullFinance(); token.impersonation = { actorId: '3', syntheticOnly: true }
    assert.equal(await status('/admin/finanzas/impuestos'), 403, 'signed actuation presence denies module before grants')
    assert.equal(await status('/admin/finanzas/presupuesto'), 403)
    adopted = false
    assert.equal(await status('/api/admin/finanzas/impuestos'), 403)
  }
  assert.equal(policy.grantAllowsArea4Capability([
    { codigo: 'admin.clientes', lectura: true, escritura: true },
    { codigo: 'admin.clientes.ggcc.draxton', lectura: false, escritura: false },
  ], 'admin.clientes.ggcc.draxton.personal', 'lectura'), false)
  // A FUTURE contract in an EXISTING CRM code cannot inherit today's grants.
  set('GERENTE'); futureSurfacePath = '/admin/crm/contactos'
  grants = [{ codigo: 'admin.crm.contactos', lectura: true, escritura: true, confirmar: true, exportar: true }]
  adopted = false
  assert.equal(await status(futureSurfacePath), 403, 'future surface precedes unadopted Gerente compatibility')
  adopted = true
  assert.equal(await status(futureSurfacePath), 403, 'exact old grants without personal surface consent remain closed')
  consentCapabilities.add('lectura')
  assert.equal(await status(futureSurfacePath), 200, 'validated personal consent plus exact live V dispatches')
  grants = [{ codigo: 'admin.crm', lectura: true, escritura: true, confirmar: true, exportar: true }]
  assert.equal(await status(futureSurfacePath), 403, 'a broad parent cannot authorize the new surface even with a consent result')
  dbError = { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } }
  assert.equal(await status(futureSurfacePath), 403, 'missing adoption schema cannot open a future surface')
  set('GERENTE'); futureSurfacePath = '/api/admin/crm/contactos/synthetic/actividades'
  grants = [{ codigo: 'admin.crm.contactos', lectura: false, escritura: true, confirmar: true, exportar: true }]
  consentCapabilities = new Set(['escritura'])
  assert.equal(await status(futureSurfacePath, 'POST', {}), 403, 'E without V cannot mutate a future surface')
  grants[0].lectura = true; consentCapabilities.add('lectura')
  assert.equal(await status(futureSurfacePath, 'POST', {}), 200, 'V+E both consented and exact can dispatch')
  consentCapabilities.delete('escritura')
  assert.equal(await status(futureSurfacePath, 'POST', {}), 403, 'a read-only entitlement cannot mutate')
  set('SUPER_ADMIN', 3); futureSurfacePath = '/admin/crm/contactos'
  adopted = false
  assert.equal(await status(futureSurfacePath), 200, 'the real canonical owner alone has the unassigned exception')
  token.impersonation = { syntheticOnly: true }
  assert.equal(await status(futureSurfacePath), 403, 'acting never reuses the owner exception')
  set('VISOR')
  grants = [{ codigo: 'admin.rentabilidad', lectura: true, escritura: true, confirmar: true, exportar: true }]
  assert.equal(await status('/admin/rentabilidad/facturas-faltantes'), 403, 'Area 4 grants do not authorize documentary intake')
  invoiceEnv.RENTABILIDAD_ENABLED = '0'
  assert.equal(await status('/api/admin/rentabilidad/invoices'), 404, 'closed documentary runtime remains unavailable, not a missing fixture import')
  invoiceEnv.RENTABILIDAD_ENABLED = '1'; invoiceAllowed = true; grants = []
  assert.equal(await status('/admin/rentabilidad/facturas-faltantes'), 200, 'independent live documentary delegation dispatches with no profitability grant')
  assert.equal(await status('/api/admin/rentabilidad/invoices/permissions'), 200, 'delegated user may read documentary permissions; handler retains filtering')
  assert.equal(await status('/admin/rentabilidad'), 403, 'documentary authority does not open general profitability')
  token.impersonation = { syntheticOnly: true }
  assert.equal(await status('/api/admin/rentabilidad/invoices'), 403, 'acting cannot reuse documentary delegation')
  delete token.impersonation
  set('GERENTE'); grants = fullFinance()
  for (const path of ['/admin/empleados/nominas', '/admin/empleados/escenarios-salariales', '/api/admin/finanzas/nominas']) {
    assert.equal(await status(path), 403, 'Gerente and full finance ACL do not substitute the native payroll identity')
  }
  console.log(JSON.stringify({ ok: true, checks, registeredAdminPages: pages.length, templateProfiles: AREA4_TEMPLATES.length + 1,
    evidence: 'REAL_MIDDLEWARE_WITH_SYNTHETIC_DB_AND_SESSION', renderedPages: false, httpAcceptance: false,
    confirmationAudit: 'PRE_DISPATCH_ATTEMPT_ONLY', databaseWrites: false }))
}
run().catch(e => { console.error(e); process.exitCode = 1 })
