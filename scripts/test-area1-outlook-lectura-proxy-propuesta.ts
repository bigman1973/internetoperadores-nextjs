import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import test, { after } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

/**
 * Gate causal NUEVO: proxy.js REAL COMPLETO actual frente a git show fa2 fijo.
 * Sólo 43 solicitudes nuevas; NO reejecuta las 108 históricas ni las 764 previas.
 * No aplica patches, instancia PrismaClient, construye, publica, conecta a red,
 * ejecuta SQL ni escribe BD. 200 + x-middleware-next=1 sólo acredita despacho.
 *
 * Registro/política/ACL/consentimiento/boundaries: código REAL en allowlist VM.
 * Sesión, filas y ledger de actuación: proveedores sintéticos estrictos del
 * harness existente, NO auth permisivo. No acredita JWT criptográfico, handler,
 * OAuth/Graph, BD real, UI ni Production. Los dos FAIL 0b9 siguen congelados y
 * NO revalidados: no pertenecen al gate causal y nunca se convierten en PASS.
 * 0 BLOCK estático sólo en el alcance nuevo; NO evidencia UI ni cierre global.
 *
 * Ejecutar desde el repo:
 *   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test ./node_modules/.bin/tsx --test scripts/test-area1-outlook-lectura-proxy-propuesta.ts
 */
const ROOT = resolve(dirname(process.argv[1]), '..')
const BASE = 'fa2a1c85789bc909c999fd77c077b802a8144aaf'
const BASE_SHA = 'ac0ff5260c9a8012ee23762a8f3bbcb0b800cd202a89920c382ba27128bdf206'
// Literal aprobado autocontenido: no depende de archivos privados de la sesión.
const literalPatch = `diff --git a/proxy.js b/proxy.js
index c2888f0ebf977e6f098321eb5b1bb93a31a03648..edfced265e667b686cf395085113755f3a98d2f4 100644
--- a/proxy.js
+++ b/proxy.js
@@ -4,6 +4,7 @@
 import { highRiskApiRequirement } from './lib/high-risk-api-policy';
 import { hasAltaContractCapability } from './lib/altas/contrato-access';
 import { isM365LegacyLocalActivity, m365LegacyLocalSandboxEnabled, m365LegacyMailRouteFromPath, m365LegacyPendingBody } from './lib/m365-legacy-policy';
+import { m365FichaLecturaRequestAllowed } from './lib/area1-m365';
${' '}
 const SAFE_API_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
 const IMPERSONATION_HEADER = 'x-io-impersonation-context';
@@ -1155,7 +1156,11 @@
       && request.method === 'POST' && m365LegacyMailRouteFromPath(path)) {
       return NextResponse.json(m365LegacyPendingBody(), { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
     }
-    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed) return blockedBoundary(
+    // CRM: sólo el GET propio de lectura exacta; no altera autenticación/ACL ni la ventana financiera.
+    const crmOutlookReadAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
+      && !request.headers.has(EXPECTED_IMPERSONATION_SESSION_HEADER)
+      && m365FichaLecturaRequestAllowed(request);
+    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed && !crmOutlookReadAllowed) return blockedBoundary(
       'Sincronizaciones y comunicaciones externas desactivadas en este lanzamiento; las acciones financieras manuales siguen disponibles.',
       'FINANCE_EXTERNAL_ACTIONS_DISABLED',
     );
`
const PATCH_SHA = '709393d9658cccc911df0cff117d93ad4bf92f6fee419b214ef269e1df985fac'
const PROXY_SHA = '2a72be1280f073f9c108793e5861dd930dbcaff0cb3441c940fc2f3f0f3be949'
const HELPER_SHA = '95da2beebb24d38ee453fc9faefb7f13972b79be04767574a8c5fe7d859c0071'
const A5_FILE = 'scripts/test-area5-sync-proxy.cjs'
const A5_SHA = '7603089b5427a1ca4e1522e511dfb34254224a503462b0c5b22c03c2904e700a'
const hash = (text: string) => crypto.createHash('sha256').update(text).digest('hex')
const baseline = execFileSync('git', ['show', `${BASE}:proxy.js`], { cwd: ROOT, encoding: 'utf8' })
const actual = readFileSync(resolve(ROOT, 'proxy.js'), 'utf8')
const helperSource = readFileSync(resolve(ROOT, 'lib/area1-m365.ts'), 'utf8')
const a5SuiteSource = readFileSync(resolve(ROOT, A5_FILE), 'utf8')
// Evidencia histórica EXACTA: no solicitudes, no reinterpretación como PASS.
const historicalBase0b9 = Object.freeze({
  base: '0b9ea5a9817b37c3f1eb3e034651841a9f4c6fba', requests: 108, passed: 106, failed: 2,
  revalidated: false, status: 'NO revalidated', unresolved: true,
  oracles: Object.freeze([
    Object.freeze({ name: 'PROPUESTA: usuario inactivo exige 403 (401 baseline es discrepancia, NO PASS)',
      expected: 403, observed: 401, baselineObserved: 401, proposalObserved: 401, result: 'FAIL', historicalBase0b9: true }),
    Object.freeze({ name: 'PROPUESTA: ruta vecina/externa/no canónica /api/admin/crm/empresas/importar NO despacho',
      expected: 403, observed: 200, baselineObserved: 200, proposalObserved: 200, result: 'FAIL', historicalBase0b9: true }),
  ]),
})
console.log('HISTÓRICO SEPARADO — 2 FAIL no solucionados; NO revalidated:', JSON.stringify(historicalBase0b9))
assert.equal(hash(literalPatch), PATCH_SHA, 'Literal fa2 autocontenido INTACTO')
assert.equal(hash(baseline), BASE_SHA, 'Baseline obtenido del commit fa2 fijo, nunca HEAD')
assert.equal(hash(actual), PROXY_SHA, 'Se prueba el proxy REAL con el literal ya aplicado')
assert.equal(hash(helperSource), HELPER_SHA, 'Helper inmutable')
assert.equal(hash(a5SuiteSource), A5_SHA, 'Suite A5 original inmutable')

// Integridad, NO puntuación auth: aplicación y reversión literales en memoria.
function literalInMemory(source: string, reverse = false): string {
  const lines = literalPatch.trimEnd().split('\n')
  assert.equal(lines[0], 'diff --git a/proxy.js b/proxy.js')
  assert.deepEqual(lines.slice(2, 4), ['--- a/proxy.js', '+++ b/proxy.js'])
  let result = source, hunks = 0
  for (let index = 4; index < lines.length;) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[index++])
    assert.ok(header, 'Cabecera de hunk literal inválida')
    const before: string[] = [], after: string[] = []
    while (index < lines.length && !lines[index].startsWith('@@')) {
      const line = lines[index++]
      assert.ok([' ', '-', '+'].includes(line[0]))
      if (line[0] !== '+') before.push(line.slice(1))
      if (line[0] !== '-') after.push(line.slice(1))
    }
    assert.equal(before.length, Number(header[2])); assert.equal(after.length, Number(header[4]))
    const old = (reverse ? after : before).join('\n') + '\n', next = (reverse ? before : after).join('\n') + '\n'
    assert.equal(result.split(old).length, 2, 'Hunk no único o baseline incompatible')
    result = result.replace(old, next); hunks++
  }
  assert.equal(hunks, 2)
  return result
}
assert.equal(literalInMemory(baseline), actual, 'Fuente REAL = fa2 + literal EXACTO, sin otros cambios')
assert.equal(literalInMemory(actual, true), baseline, 'Reversión literal EXACTA = fa2')
const readonlyBlock = (text: string) => {
  const start = text.indexOf('  // Production deployment window:')
  const end = text.indexOf('  // Rutas internas de alto riesgo fuera de Finanzas:')
  assert.ok(start >= 0 && end > start)
  return text.slice(start, end)
}
assert.equal(readonlyBlock(actual), readonlyBlock(baseline), 'FinanceDeploymentRO íntegro byte por byte')
const payrollDefinition = "    const payrollSyncAllowed = path === '/api/admin/nominas/sync'\n      && (request.method === 'GET' || request.method === 'POST');"
const payrollPendingCondition = "    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed\n      && request.method === 'POST' && m365LegacyMailRouteFromPath(path)) {"
const payrollFinalCondition = '    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed'
for (const source of [baseline, actual]) {
  assert.ok(source.includes(payrollDefinition)); assert.ok(source.includes(payrollPendingCondition))
  assert.equal(source.split(payrollFinalCondition).length - 1, 2, 'AMBAS condiciones conservan !payrollSyncAllowed')
}
assert.ok(baseline.includes(payrollFinalCondition + ') return blockedBoundary('))
assert.ok(actual.includes(payrollFinalCondition + ' && !crmOutlookReadAllowed) return blockedBoundary('))
const STAGE: Record<string, string | undefined> = {
  AREA4_OWNER_USER_ID: '3', AREA1_M365_SOLO_LECTURA: '1', AREA1_M365_PRODUCCION: '0',
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  DATABASE_URL: 'postgresql://io_staging_finanzas@127.0.0.1:9/io_staging_finanzas',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  FINANCE_MODEL_PRODUCTION_ENABLED: '0', NODE_ENV: 'test', NEXTAUTH_URL: 'https://staging.internetoperadores.com',
  NEXTAUTH_SECRET: 'vm-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
}
const ORIGIN = 'https://staging.internetoperadores.com'
const EMPRESA = '/api/admin/crm/empresas/cabcdefghijklmnopqrstuvwx'
const READ = EMPRESA + '/correos-recibidos'
const COOKIE = '__Secure-next-auth.session-token'
const SESSION = '11111111-1111-4111-8111-111111111111'
const OWNER = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], permisosArea4Vivos: true, perfilAsignado: null, grants: [], easyOnly: false }

// Lista cerrada: toda dependencia local corre con el mismo process.env de VM.
// payroll-access REAL está incluido expresamente (fixture legacy corregido).
const REAL_FILES = new Set([
  'proxy.js', 'lib/area1-m365.ts', 'lib/admin-render-surface.ts', 'lib/altas/contrato-access.ts',
  'lib/area4/approved-roles.ts', 'lib/area4/audit.ts', 'lib/area4/crm-staging-import.ts',
  'lib/area4/draxton-page-contract.ts', 'lib/area4/draxton-page-server.ts', 'lib/area4/payroll-access.ts', 'lib/area4/policy.ts',
  'lib/area4/request-policy.ts', 'lib/area4/section-assignments.ts', 'lib/area4/section-registry.ts',
  'lib/area4/surface-access-contract.ts', 'lib/area4/surface-access.ts', 'lib/area4/users-proposals.ts',
  'lib/area5/core.ts', 'lib/crm-empresa-actividad-core.ts', 'lib/finanzas/area3-review-confirm-core.ts',
  'lib/finanzas/conciliar-contract.ts', 'lib/finanzas/conciliar-issued-reference-core.ts',
  'lib/finanzas/conciliar-runtime.ts', 'lib/finanzas/easy-access-core.ts', 'lib/finanzas/finance-environment.ts',
  'lib/finanzas/prototype-staging.ts', 'lib/high-risk-api-policy.ts', 'lib/impersonation-context.ts',
  'lib/impersonation-denied-page.ts', 'lib/impersonation-policy.ts', 'lib/impersonation.ts',
  'lib/impuestos/auth-permisos.ts', 'lib/m365-legacy-policy.ts', 'lib/permisos.ts',
])
const compiled = new Map<string, string>()
function transpile(file: string, source: string): string {
  const key = file + ':' + hash(source)
  if (!compiled.has(key)) compiled.set(key, ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText)
  return compiled.get(key)!
}

type FixtureOptions = { env?: Record<string, string | undefined>; actor?: any; acting?: boolean; consent?: boolean; revokedTemplate?: boolean; badAuditOwner?: boolean }
const allStats: Record<string, number>[] = []
function fixture(mode: 'baseline' | 'actual' | 'propuesta', options: FixtureOptions = {}) {
  const env = { ...STAGE, ...options.env }
  const stats = { requests: 0, reads: 0, permissionReads: 0, jwtReads: 0, profileReads: 0, writes: 0, graph: 0, http: 0, verifiedLive: 0, actingAudit: 0, signedContexts: 0 }
  allStats.push(stats)
  const faults: string[] = [], errors: string[] = [], actingEvents: any[] = []
  const context = vm.createContext({ process: { env }, Headers, URL, URLSearchParams, performance,
    TextDecoder, TextEncoder, Request, Response, ReadableStream, Buffer, Uint8Array, ArrayBuffer, atob,
    console: { error(...args: any[]) { errors.push(args.map(String).join(' ')) }, warn() {}, info() {} },
    fetch() { stats.http++; stats.graph++; throw Error('NETWORK_FORBIDDEN') },
  })
  const copy = (value: any) => { context.__json = JSON.stringify(value); return vm.runInContext('JSON.parse(__json)', context) }
  // Los snapshots son DTO JSON: clon estándar y reentrada al realm de la VM
  // para que closedRecord compare el Object.prototype correcto, no el del host.
  context.structuredClone = (value: any) => copy(structuredClone(value))
  let actor = copy(options.actor === undefined ? OWNER : options.actor)
  let personalAudit: any = null, sectionAudit: any = null
  let areas = copy([{ id: 'area-crm-empresas', codigo: 'admin.crm.empresas', padre: null, activo: true }])
  const fail = (message: string): never => { faults.push(message); throw Error(message) }
  const forbidWrite = () => { stats.writes++; return fail('DB_WRITE_FORBIDDEN') }
  const rowsFor = (id: number) => id === 3 ? actor?.id === 3 ? actor : copy(OWNER) : actor?.id === id ? actor : null
  function permissionRows(user: any) {
    return (user?.grants || []).map((grant: any) => ({ ...grant, area: { codigo: grant.codigo, activo: true } }))
  }
  const database: any = {
    usuarioAdmin: { async findUnique(query: any) {
      stats.reads++; assert.ok(query.select); assert.equal(typeof query.where.id, 'number')
      const user = rowsFor(query.where.id)
      if (!user) return null
      const row = copy({ ...user, permisos: permissionRows(user) })
      return row
    } },
    permisoArea: {
      async findUnique(query: any) { stats.reads++; assert.ok(query.select); return copy(areas.find((area: any) => area.codigo === query.where.codigo) || null) },
      async findMany(query: any) {
        stats.reads++; assert.ok(query.select)
        return copy(areas.filter((area: any) => (query.where?.activo === undefined || area.activo === query.where.activo)
          && (!query.where?.codigo?.in || query.where.codigo.in.includes(area.codigo))))
      },
    },
    permisoUsuario: {
      async findMany(query: any) {
        stats.reads++; stats.permissionReads++; assert.ok(query.select)
        const codes = query.where.area.codigo.in
        return copy(permissionRows(rowsFor(query.where.usuarioId)).filter((row: any) => codes.includes(row.area.codigo)))
      },
      async count(query: any) { stats.reads++; return permissionRows(rowsFor(query.where.usuarioId)).filter((row: any) => row.lectura || row.escritura).length },
    },
    auditoriaPermisosArea4: {
      async findFirst(query: any) {
        stats.reads++; assert.ok(query.select); assert.ok(query.orderBy)
        if (query.where.operacion === 'PERFIL_APLICADO') return personalAudit && query.where.objetivoUsuarioId === actor?.id ? personalAudit : null
        return sectionAudit && query.where.areaCodigo === 'section:' + sectionAudit.despues.sectionKey ? sectionAudit : null
      },
    },
    $transaction: forbidWrite, $queryRaw: () => fail('SQL_FORBIDDEN'), $queryRawUnsafe: () => fail('SQL_FORBIDDEN'),
    $executeRaw: forbidWrite, $executeRawUnsafe: forbidWrite,
  }
  for (const model of [database.usuarioAdmin, database.permisoArea, database.permisoUsuario, database.auditoriaPermisosArea4]) {
    for (const method of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']) model[method] = forbidWrite
  }
  const cache = new Map<string, any>()
  let actingProvider: any
  function load(file: string): any {
    if (!REAL_FILES.has(file)) return fail('UNEXPECTED_MODULE:' + file)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} as any }; cache.set(file, module)
    const source = file === 'proxy.js' ? mode === 'baseline' ? baseline : actual : readFileSync(resolve(ROOT, file), 'utf8')
    const requireInVM = (name: string): any => {
      if (name === 'next/server') return { NextRequest, NextResponse }
      if (name === 'node:crypto') return crypto
      if (name === 'zod') return { z }
      if (name === '@prisma/client') return { Prisma } // No PrismaClient disponible.
      if (name === 'next/headers') return { headers: () => fail('UNEXPECTED_HEADERS_PROVIDER') }
      if (name === 'react') return { cache: (fn: any) => fn } // Sólo proveedor de caché, no decisiones.
      if (name === 'next-auth/jwt') return { encode: () => fail('JWT_ENCODE_FORBIDDEN'), async getToken(input: any) {
        stats.jwtReads++; assert.equal(input.secret, env.NEXTAUTH_SECRET); assert.equal(input.cookieName, COOKIE)
        const value = input.req.cookies.get(COOKIE)?.value
        if (!value) return null
        assert.equal(value, options.acting ? 'vm-verified-acting' : 'vm-verified-native', 'Cookie no verificada')
        if (!actor) return null
        const token: any = copy({ id: String(actor.id), userType: 'admin', role: actor.rol, name: 'Fixture' })
        if (options.acting) token.impersonation = copy({ v: 'v1', sessionId: SESSION, actorId: '3', actorName: 'Owner fixture',
          targetId: String(actor.id), targetName: 'Reader fixture', expiresAt: '2099-01-01T00:00:00.000Z', sourceSessionHash: 'a'.repeat(64) })
        return token
      } }
      let target = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? relative(ROOT, resolve(ROOT, dirname(file), name)) : null
      if (target === 'lib/prisma') return { __esModule: true, default: database }
      if (target === 'lib/finanzas/easy-access-profile') return { async isEasyOnlyFinanceUser(id: number) {
        stats.profileReads++; const user = rowsFor(id); if (!user || typeof user.easyOnly !== 'boolean') return fail('PROFILE_NOT_READABLE')
        return user.easyOnly
      } }
      if (target === 'lib/impersonation-context') {
        const real = load('lib/impersonation-context.ts')
        return { ...real, signTrustedImpersonationContext(...args: any[]) {
          stats.signedContexts++
          return real.signTrustedImpersonationContext(...args)
        } }
      }
      if (target === 'lib/impersonation') {
        if (!actingProvider) {
          const real = load('lib/impersonation.ts')
          actingProvider = { ...real, async resolveLiveImpersonation(token: any) {
            const claims = real.readImpersonationClaims(token); assert.ok(options.acting && claims)
            const policy = load('lib/impersonation-policy.ts')
            context.__expires = claims.expiresAt
            const dates = vm.runInContext('({ expiresAt: new Date(__expires), now: new Date() })', context)
            const decision = policy.evaluateLiveImpersonation({ sessionFound: true, closed: false,
              ...dates, actor: copy(OWNER), target: actor,
              sourceSessionMatches: claims.sourceSessionHash === 'a'.repeat(64), runtimeEnabled: policy.impersonationEnabled(env) })
            if (!decision.ok) return fail('LIVE_SESSION_FIXTURE_INVALID:' + decision.code)
            stats.verifiedLive++
            return copy({ active: { sessionId: SESSION, targetName: 'Reader fixture', targetId: String(actor.id) },
              actor: { id: 3 }, target: { id: actor.id }, reason: 'Prueba sintética verificada' })
          }, async appendImpersonationAudit(event: any) { stats.actingAudit++; actingEvents.push(event) },
          async terminateImpersonationToken() { return fail('UNEXPECTED_TERMINATE') },
          }
        }
        return actingProvider
      }
      if (!target) return fail('UNEXPECTED_MODULE:' + name)
      if (!target.endsWith('.ts') && !target.endsWith('.js')) target += '.ts'
      return load(target)
    }
    const wrapper = vm.runInContext('(function(require,module,exports){\n' + transpile(file, source) + '\n})', context, { filename: file })
    wrapper(requireInVM, module, module.exports)
    return module.exports
  }
  const proxyModule = load('proxy.js')
  function nativeReader() {
    context.__registry = load('lib/area4/section-registry.ts')
    context.__sections = load('lib/area4/section-assignments.ts')
    context.__users = load('lib/area4/users-proposals.ts')
    context.__roles = load('lib/area4/approved-roles.ts')
    context.__read = READ
    const seeded = vm.runInContext(`(() => {
      const match = __registry.area4RegisteredSurface(__read, 'api');
      if (!match || match.baseline) throw Error('EXPECTED_REAL_NEW_SURFACE');
      const areas = [{ id:'area-crm-empresas', codigo:'admin.crm.empresas', padre:null, activo:true }];
      const roles = { superadmin:'', gerente:'', contabilidad:'', comercial:'', draxton:'', empleado:'V' };
      const empty = __sections.emptyArea4SectionAssignmentState();
      const evidence = { sectionKey:match.section.key, auditId:'synthetic-section', auditCreatedAt:'2026-12-24T00:00:00.000Z',
        valid:true, surfaces:[__sections.area4AssignmentSurface(match)], roles };
      const assignments = { ...empty, assignments:[evidence] };
      const state = { users:[], areas, profiles:[], assignments };
      const templates = __users.resolvedUsersRoles(state);
      const compiled = __roles.approvedCodePermissions('empleado', {crm:'V'}, areas.map(a=>a.codigo), templates);
      if (compiled['admin.crm.empresas'] !== 'V') throw Error('EXPECTED_ONLY_EXACT_NATIVE_V');
      const grants = [{ areaId:areas[0].id, codigo:areas[0].codigo, lectura:true, escritura:false, confirmar:false, exportar:false }];
      const nativeRole = __roles.ROLE_ENUM.empleado;
      const actor = { id:19, activo:true, rol:nativeRole, roles:[nativeRole], permisosArea4Vivos:true, perfilAsignado:null, easyOnly:false, grants };
      const sectionAudit = { id:'synthetic-section', actorId:3, createdAt:new Date('2026-12-24T00:00:00.000Z'), despues:{
        version:1, sectionKey:match.section.key, surfaces:evidence.surfaces, roles, confirmed:true, ownerId:3,
        revision:'1'.repeat(64), catalogueRevision:empty.catalogueRevision, baselineRevision:empty.baselineRevision } };
      const personalAudit = { id:'synthetic-person', actorId:3, createdAt:new Date('2026-12-24T00:00:00.000Z'), despues:{
        ...actor, grants, approvedRole:'empleado', extras:{crm:'V'}, confirmed:true, ownerId:3, revision:'2'.repeat(64),
        roleTemplateSnapshot:__users.captureRoleTemplateSnapshot(state, compiled), assignmentRevision:empty.revision,
        registryEntitlements:[{ id:match.id, descriptor:match.descriptor, sectionKey:match.section.key, code:match.section.areaCode,
          actions:'V', assignmentAuditId:'synthetic-section' }] } };
      return { actor, sectionAudit, personalAudit, areas };
    })()`, context)
    actor = seeded.actor; areas = seeded.areas
    sectionAudit = seeded.sectionAudit; personalAudit = options.consent === false ? null : seeded.personalAudit
    if (options.revokedTemplate) sectionAudit.despues.roles.empleado = ''
    if (options.badAuditOwner) personalAudit.actorId = 999
  }
  return {
    stats, faults, errors, actingEvents, nativeReader,
    setActor(value: any) { actor = copy(value) },
    async request(path: string, input: { method?: string; headers?: Record<string, string | null>; body?: string; origin?: string } = {}) {
      stats.requests++
      const headers = new Headers({ origin: input.origin || ORIGIN, 'sec-fetch-site': 'same-origin' })
      if (actor) headers.set('cookie', `${COOKIE}=${options.acting ? 'vm-verified-acting' : 'vm-verified-native'}`)
      for (const [key, value] of Object.entries(input.headers || {})) value === null ? headers.delete(key) : headers.set(key, value)
      const url = /^https?:/.test(path) ? path : (input.origin || ORIGIN) + path
      const request = new NextRequest(url, { method: input.method || 'GET', headers, ...(input.body === undefined ? {} : { body: input.body }) })
      let timer: ReturnType<typeof setTimeout> | undefined
      const response = await Promise.race([proxyModule.proxy(request), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('PROXY_TIMEOUT')), 2000)
      })]).finally(() => { if (timer) clearTimeout(timer) })
      void request.body?.cancel().catch(() => undefined)
      return response as NextResponse
    },
  }
}

const scores: Record<string, { cases: number; passed: number; failed: number; dispatches: number }> = {}
const observed: { name: string; status: number; dispatch: boolean }[] = []
let scheduled = 0
function scenario(name: string, group: string, body: () => Promise<{ response: NextResponse; f: ReturnType<typeof fixture>; status: number; dispatch?: boolean; extra?: () => void | Promise<void> }>) {
  scheduled++
  test(name, async () => {
    const score = scores[group] ||= { cases: 0, passed: 0, failed: 0, dispatches: 0 }; score.cases++
    try {
      const { response, f, status, dispatch = false, extra } = await body()
      const dispatched = response.headers.get('x-middleware-next') === '1'
      observed.push({ name, status: response.status, dispatch: dispatched }); if (dispatched) score.dispatches++
      assert.deepEqual(f.faults, [], 'Ningún módulo/proveedor ausente puede contar como negativa correcta')
      assert.deepEqual(f.errors, [], 'Ningún 503 de un import faltante puede pasar la batería')
      assert.equal(f.stats.writes, 0, 'GET/negativas no escriben en BD')
      assert.equal(f.stats.graph, 0); assert.equal(f.stats.http, 0)
      assert.equal(response.status, status, `Respuesta REAL: ${await response.clone().text()}`)
      assert.equal(dispatched, dispatch, 'Comprobar despacho real, no sólo status')
      await extra?.(); score.passed++
    } catch (error) { score.failed++; throw error }
  })
}
function check(name: string, group: string, mode: 'baseline' | 'actual' | 'propuesta', path = READ, status = 403,
  options: FixtureOptions = {}, input: Parameters<ReturnType<typeof fixture>['request']>[1] = {}, native = false,
  extra?: (f: ReturnType<typeof fixture>, response: NextResponse) => void | Promise<void>) {
  scenario(name, group, async () => {
    const f = fixture(mode, options); if (native) f.nativeReader()
    const response = await f.request(path, input)
    return { f, response, status, dispatch: status === 200, extra: () => extra?.(f, response) }
  })
}

// Archivo original archivado fuera del repo. Estas funciones NO se invocan:
// preservarlas no programa ni ejecuta las 108 solicitudes históricas.
function historicalCasesNotRun() {
for (const query of ['', '?tipo=correo', '?tipo=reuniones']) {
  check(`BASELINE 0b9: flag lectura=1/externaldisabled=1 ${query || 'default'} → 403`, 'baseline', 'baseline', READ + query)
  check(`PROPUESTA EN MEMORIA: owner vivo ${query || 'default'} → despacho 200 nativo`, 'propuesta-owner', 'propuesta', READ + query, 200,
    {}, {}, false, f => { assert.ok(f.stats.reads > 0); assert.ok(f.stats.jwtReads > 1) })
  check(`PROPUESTA EN MEMORIA: sólo V exacta + consentimiento ${query || 'default'} → 200`, 'acl-nativa', 'propuesta', READ + query, 200,
    {}, {}, true, f => { assert.ok(f.stats.reads > 3); assert.equal(f.stats.writes, 0) })
}
check('BASELINE control: GET /empresas/importar ya despacha 200; NO nueva excepción', 'baseline-controles', 'baseline', '/api/admin/crm/empresas/importar', 200)
check('BASELINE control nativo: inactivo devuelve 401 con bloqueo externo apagado', 'baseline-controles', 'baseline', READ, 401,
  { actor: { ...OWNER, activo: false }, env: { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' } })
for (const value of [undefined, '', '0', 'true', 'yes', '1 ', ' 1', '2']) {
  check(`PROPUESTA: flag literal ${JSON.stringify(value)} → 403`, 'flag-cerrada', 'propuesta', READ, 403, { env: { AREA1_M365_SOLO_LECTURA: value } })
}
for (const origin of ['https://www.internetoperadores.com', ORIGIN]) {
  check(`PROPUESTA: host propio exacto ${origin} → 200`, 'propuesta-owner', 'propuesta', READ, 200, {}, { origin })
  check(`PROPUESTA: origin ausente + sec-fetch same-origin ${origin} → 200 según helper literal`, 'propuesta-owner', 'propuesta', READ, 200,
    {}, { origin, headers: { origin: null } })
}
const queryNegatives = [
  '?extra=1', '?tipo=correo&extra=1', '?tipo=correo&tipo=correo', '?tipo=correo&tipo=reuniones',
  '?tipo=', '?tipo', '?tipo=desconocido', '?tipo=Correo', '?tipo=%20correo', '?tipo=correo%20',
  '?tipo=reuniones&', '?tipo=correo&email=a%40example.test', '?mailbox=a%40example.test',
  '?email=a%40example.test', '?correo=a%40example.test', '?as=3', '?usuarioId=3', '?actorId=3', '?targetId=3',
  '?next-action=x', '?tipo[]=correo', '?%00tipo=correo', '?tipo=correo#fragment',
]
// Un ampersand final vacío no es otro parámetro para URLSearchParams: contrato
// literal lo acepta. No se presenta ese caso como una negativa de seguridad.
for (const query of queryNegatives.filter(query => query !== '?tipo=reuniones&')) check(`PROPUESTA: query fuera de contrato ${query} NO despacho`, 'negativas-query', 'propuesta', READ + query)
check('PROPUESTA: ampersand final vacío conserva contrato URLSearchParams literal', 'contrato-literal', 'propuesta', READ + '?tipo=reuniones&', 200)
for (const path of [
  EMPRESA + '/mail', EMPRESA + '/email', EMPRESA + '/enviar', EMPRESA + '/enviar-correo',
  EMPRESA + '/correos', EMPRESA + '/correos-recibidos/extra', EMPRESA + '/correo-recibido',
  EMPRESA + '/correos-recibidos/sync', EMPRESA + '/correos-recibidos/importar',
  EMPRESA + '/sincronizar', EMPRESA + '/importar', '/api/admin/crm/empresas/sync',
  '/api/admin/crm/empresas/importar', '/api/admin/crm/contactos/42/correos-recibidos',
  '/api/admin/leads/42/mail', '/api/other/correos-recibidos', READ + '/', READ.replace('/empresas/', '/empresas//'),
  READ.replace('correos-recibidos', '%63orreos-recibidos'), READ.replace('cabcdefghijklmnopqrstuvwx', 'cabc%2Fdef'),
  READ.replace('/crm/', '/%63rm/'), READ.replace('correos-recibidos', 'CORREOS-RECIBIDOS'),
]) check(`PROPUESTA: ruta vecina/externa/no canónica ${path} NO despacho`, 'negativas-rutas', 'propuesta', path)
for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) check(`PROPUESTA: ${method} nunca recibe excepción`, 'negativas-metodos', 'propuesta', READ, 403,
  {}, { method, ...(method === 'HEAD' ? {} : { body: '{}' }) })
for (const [name, input] of [
  ['next-action', { headers: { 'next-action': 'fixture-action' } }],
  ['wrong Origin', { headers: { origin: 'https://evil.example.test' } }],
  ['missing sec-fetch-site', { headers: { 'sec-fetch-site': null } }],
  ['cross-site', { headers: { 'sec-fetch-site': 'cross-site' } }],
  ['same-site', { headers: { 'sec-fetch-site': 'same-site' } }],
  ['HTTP', { origin: 'http://staging.internetoperadores.com' }],
  ['wrong host', { origin: 'https://evil.example.test' }],
  ['expected acting-session no claims', { headers: { 'x-io-acting-session': SESSION } }],
] as const) check(`PROPUESTA: ${name} NO despacho`, 'negativas-boundary', 'propuesta', READ, 403, {}, input)
for (const query of ['', '?tipo=correo', '?tipo=reuniones']) for (const disabled of ['0', '1']) {
  check(`PROPUESTA: FINANCE_DEPLOYMENT_READ_ONLY=1 siempre 403; external=${disabled}; ${query || 'default'}`, 'readonly-intacto', 'propuesta', READ + query, 403,
    { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: disabled } }, {}, false,
    (_f, response) => assert.equal(response.headers.get('x-middleware-next'), null))
}
check('PROPUESTA: SIN sesión → 401 nativo', 'acl-nativa', 'propuesta', READ, 401, { actor: null })
check('PROPUESTA: usuario inactivo exige 403 (401 baseline es discrepancia, NO PASS)', 'contrato-inactivo', 'propuesta', READ, 403,
  { actor: { ...OWNER, activo: false } })
check('PROPUESTA: usuario adoptado SIN V exacta → 403, sin Grant padre', 'acl-nativa', 'propuesta', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [] } })
check('PROPUESTA: sólo V sin evidencia personal → 403', 'acl-nativa', 'propuesta', READ, 403, { consent: false }, {}, true)
check('PROPUESTA: V exacta pero plantilla revocada → 403', 'acl-nativa', 'propuesta', READ, 403, { revokedTemplate: true }, {}, true)
check('PROPUESTA: V exacta pero auditoría de otro actor → 403', 'acl-nativa', 'propuesta', READ, 403, { badAuditOwner: true }, {}, true)
check('PROPUESTA: Grant padre admin.crm nunca autoriza esta superficie nueva', 'acl-nativa', 'propuesta', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [{ codigo: 'admin.crm', lectura: true, escritura: false, confirmar: false, exportar: false }] } })
check('PROPUESTA: perfil mínimo vivo no hereda la excepción de Outlook', 'acl-nativa', 'propuesta', READ, 403, { actor: { ...OWNER, easyOnly: true } })
for (const query of ['', '?tipo=correo', '?tipo=reuniones']) {
  check(`PROPUESTA: actuación verificada REAL boundary ${query || 'default'} → 403 sin excepción ni headers inventados`, 'actuacion-verificada', 'propuesta', READ + query, 403,
    { acting: true }, {}, true, (f, response) => {
      assert.equal(f.stats.verifiedLive, 1)
      assert.equal(f.stats.actingAudit, 1)
      assert.equal(f.actingEvents[0].detail.code, 'IMPERSONATION_ROUTE_DENIED')
      assert.equal(f.stats.signedContexts, 0)
      assert.equal(response.headers.get('x-middleware-request-x-io-impersonation-context'), null)
    })
}
check('PROPUESTA: cabecera CLIENTE no firmada se elimina, no fabrica autoridad', 'contrato-literal', 'propuesta', READ, 200,
  {}, { headers: { 'x-io-impersonation-context': 'UNTRUSTED_BROWSER_VALUE_NOT_A_SIGNATURE' } }, false,
  (_f, response) => assert.equal(response.headers.get('x-middleware-request-x-io-impersonation-context'), null))
for (const path of ['/api/admin/leads/42/enviar-email', '/api/admin/leads-mantenimiento/42/enviar-email', '/api/altas/42/enviar-contrato']) {
  for (const mode of ['baseline', 'propuesta'] as const) check(`${mode}: OLD pending POST branch ${path} → 503 informativo`, 'old-pending-intacto', mode, path, 503,
    { env: { FINANCE_STAGING_SANDBOX: '0', M365_LEGACY_LEADS_MAIL_ENABLED: '1', M365_LEGACY_MANTENIMIENTO_MAIL_ENABLED: '1', M365_LEGACY_ALTAS_MAIL_ENABLED: '1' } },
    { method: 'POST', body: '{}' }, false,
    async (_f, response) => {
      assert.equal(response.headers.get('x-middleware-next'), null)
      const body = await response.clone().json()
      assert.equal(body.success, false)
      assert.equal(body.code, 'M365_LEGACY_PENDING')
      assert.equal(body.message, 'Envio pendiente de activar (se hara desde Mi Outlook)')
    })
}
// Controles nativos de la política de alto riesgo: realmente carga permisos.ts
// y hace lecturas Prisma permitidas; un import ausente no cuenta como denegación.
check('PROPUESTA: alto riesgo SIN sesión mantiene 401', 'alto-riesgo-real', 'propuesta', '/api/admin/configuracion/estrategias', 401, { actor: null })
check('PROPUESTA: alto riesgo sin permisos mantiene 403 (sin auth permissivo)', 'alto-riesgo-real', 'propuesta', '/api/admin/facturacion/resumen', 403,
  { actor: { ...OWNER, id: 19, rol: 'VISOR', roles: ['VISOR'], permisosArea4Vivos: false, grants: [] } }, {}, false,
  f => assert.ok(f.stats.permissionReads > 0, 'verificarPermisoServer REAL debe leer la ACL nativa'))
check('PROPUESTA: alto riesgo owner vivo verifica permiso nativo y despacha 200', 'alto-riesgo-real', 'propuesta', '/api/admin/configuracion/estrategias', 200,
  {}, {}, false, f => assert.ok(f.stats.reads > 1))

}

// La suite A5 ORIGINAL se ejecuta sin modificar un solo byte. Su bloque aislado
// no es el proxy completo ni una prueba de autenticación: el adaptador únicamente
// completa el contexto que el nuevo const CRM necesita aun en rutas no CRM.
type A5Run = { cases: number; policyExecutions: number; results: unknown[] }
const a5Contrast: Record<string, A5Run> = {}
let a5ComparisonPassed = false
function originalA5Suite(source: string): A5Run {
  const result: A5Run = { cases: 0, policyExecutions: 0, results: [] }
  const sourcePath = resolve(ROOT, 'proxy.js')
  const requireOriginal = (name: string): any => {
    if (name === 'node:assert/strict') return assert
    if (name === 'node:fs') return { readFileSync(path: string, encoding: string) {
      assert.equal(path, sourcePath); assert.equal(encoding, 'utf8'); return source
    } }
    if (name === 'node:path') return { join: (...parts: string[]) => resolve(...parts) }
    if (name === 'typescript') return ts
    if (name === 'node:vm') return { runInNewContext(code: string, sandbox: any) {
      result.policyExecutions++
      const headers = new Headers({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })
      const context = vm.createContext({ ...sandbox, Headers, URL, URLSearchParams,
        request: { ...sandbox.request, headers, body: null, url: ORIGIN + sandbox.path },
        trustedHeaders: new Headers(), IMPERSONATION_HEADER: 'x-io-impersonation-context',
        EXPECTED_IMPERSONATION_SESSION_HEADER: 'x-io-acting-session',
        fetch() { throw Error('NETWORK_FORBIDDEN') },
      })
      const helper = vm.runInContext('(function(){const exports={};\n' + transpile('lib/area1-m365.ts', helperSource) + '\nreturn exports;})()', context)
      context.m365FichaLecturaRequestAllowed = helper.m365FichaLecturaRequestAllowed
      const observed = vm.runInContext(code, context)
      result.results.push(JSON.parse(JSON.stringify(observed)))
      return observed
    } }
    throw Error('A5_UNEXPECTED_MODULE:' + name)
  }
  const context = vm.createContext({ require: requireOriginal, __dirname: resolve(ROOT, 'scripts'),
    process: { env: { AREA5_PROXY_SOURCE: sourcePath } },
    console: { log(message: string) { if (message.startsWith('PASS ')) result.cases++ } },
    fetch() { throw Error('NETWORK_FORBIDDEN') },
  })
  vm.runInContext(a5SuiteSource, context, { filename: A5_FILE })
  return result
}
test('INTEGRIDAD A5: suite ORIGINAL en memoria fa2 vs actual; NO auth PASS', () => {
  a5Contrast.baseline = originalA5Suite(baseline)
  a5Contrast.actual = originalA5Suite(actual)
  assert.equal(a5Contrast.baseline.cases, 27)
  assert.equal(a5Contrast.baseline.policyExecutions, 29)
  assert.deepEqual(a5Contrast.actual, a5Contrast.baseline, 'Mismos oráculos y resultados A5 antes/después')
  a5ComparisonPassed = true
})

// ÚNICO gate causal por defecto: solicitudes nuevas al proxy COMPLETO real.
for (const query of ['', '?tipo=correo', '?tipo=reuniones']) {
  for (const native of [false, true]) {
    const actor = native ? 'V exacta + consentimiento nativo real' : 'owner vivo'
    check(`NUEVO fa2 ${actor} ${query || 'default'} → 403`, 'causal-baseline', 'baseline', READ + query, 403, {}, {}, native)
    check(`NUEVO ACTUAL ${actor} ${query || 'default'} → 200`, native ? 'causal-v-nativa' : 'causal-owner', 'actual', READ + query, 200,
      {}, {}, native, f => { assert.ok(f.stats.reads > (native ? 3 : 0)); assert.ok(f.stats.jwtReads > 1) })
  }
}
for (const value of [undefined, '0', 'true', '1 ']) {
  check(`NUEVO ACTUAL flag ${JSON.stringify(value)} → 403`, 'flag-literal', 'actual', READ, 403,
    { env: { AREA1_M365_SOLO_LECTURA: value } })
}
for (const query of ['?tipo=correo&tipo=correo', '?tipo=correo&tipo=reuniones', '?tipo=correo&extra=1', '?usuarioId=3', '?tipo=desconocido']) {
  check(`NUEVO ACTUAL query fuera de contrato ${query} → 403`, 'query-cerrada', 'actual', READ + query)
}
for (const method of ['POST', 'HEAD']) {
  check(`NUEVO ACTUAL ${method} → 403`, 'metodo-cerrado', 'actual', READ, 403, {}, { method })
}
check('NUEVO ACTUAL Origin ausente + same-origin → 200 SEGÚN literal, NO endurecimiento inventado', 'transporte-literal', 'actual', READ, 200,
  {}, { headers: { origin: null } })
for (const [name, headers] of [
  ['Origin incorrecto', { origin: 'https://evil.example.test' }],
  ['next-action', { 'next-action': 'fixture-action' }],
  ['cross-site', { 'sec-fetch-site': 'cross-site' }],
  ['expected acting-session sin claims', { 'x-io-acting-session': SESSION }],
] as const) check(`NUEVO ACTUAL ${name} → 403`, 'boundary-cerrada', 'actual', READ, 403, {}, { headers })
check('NUEVO ACTUAL actuación verificada ledger/policy REAL → 403 sin firma ni despacho', 'acting-cerrado', 'actual', READ, 403,
  { acting: true }, {}, true, (f, response) => {
    assert.equal(f.stats.verifiedLive, 1); assert.equal(f.stats.actingAudit, 1)
    assert.equal(f.actingEvents[0].detail.code, 'IMPERSONATION_ROUTE_DENIED')
    assert.equal(f.stats.signedContexts, 0)
    assert.equal(response.headers.get('x-middleware-request-x-io-impersonation-context'), null)
  })
for (const disabled of ['0', '1']) {
  check(`NUEVO ACTUAL FinanceDeploymentRO=1 external=${disabled} → 403`, 'readonly-intacto', 'actual', READ, 403,
    { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: disabled } }, {}, false,
    async (_f, response) => assert.equal((await response.clone().json()).codigo, 'FINANCE_DEPLOYMENT_READ_ONLY'))
}
check('NUEVO ACTUAL sin sesión → 401 nativo (NO caso inactivo histórico)', 'acl-alcanzada', 'actual', READ, 401, { actor: null })
check('NUEVO ACTUAL adoptado sin V → 403', 'acl-alcanzada', 'actual', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [] } })
check('NUEVO ACTUAL sólo V sin consentimiento personal → 403', 'acl-alcanzada', 'actual', READ, 403, { consent: false }, {}, true)
check('NUEVO ACTUAL V exacta pero plantilla revocada → 403', 'acl-alcanzada', 'actual', READ, 403, { revokedTemplate: true }, {}, true)
check('NUEVO ACTUAL V exacta pero auditoría otro actor → 403', 'acl-alcanzada', 'actual', READ, 403, { badAuditOwner: true }, {}, true)
check('NUEVO ACTUAL Grant padre no autoriza superficie exacta → 403', 'acl-alcanzada', 'actual', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [{ codigo: 'admin.crm', lectura: true, escritura: false, confirmar: false, exportar: false }] } })
check('NUEVO ACTUAL perfil mínimo vivo no hereda excepción → 403', 'acl-alcanzada', 'actual', READ, 403, { actor: { ...OWNER, easyOnly: true } })
for (const path of [EMPRESA + '/enviar-correo', READ + '/sync']) {
  check(`NUEVO ACTUAL vecino envío/sync ${path} → 403`, 'vecinos-cerrados', 'actual', path)
}
for (const mode of ['baseline', 'actual'] as const) {
  check(`NUEVO ${mode} pending POST legacy conservado → 503 M365_LEGACY_PENDING`, 'pending-intacto', mode, '/api/admin/leads/42/enviar-email', 503,
    { env: { FINANCE_STAGING_SANDBOX: '0', M365_LEGACY_LEADS_MAIL_ENABLED: '1' } }, { method: 'POST' }, false,
    async (_f, response) => {
      const body = await response.clone().json()
      assert.equal(body.success, false); assert.equal(body.code, 'M365_LEGACY_PENDING')
      assert.equal(body.message, 'Envio pendiente de activar (se hara desde Mi Outlook)')
    })
}
check('NUEVO ACTUAL host www exacto del helper → 200', 'transporte-literal', 'actual', READ, 200, {}, { origin: 'https://www.internetoperadores.com' })

after(() => {
  assert.equal(hash(readFileSync(resolve(ROOT, 'proxy.js'), 'utf8')), PROXY_SHA, 'proxy.js permanece INTACTO al terminar')
  assert.equal(hash(literalPatch), PATCH_SHA, 'Literal autocontenido intacto')
  const total = Object.values(scores).reduce((sum, score) => sum + score.cases, 0)
  const passed = Object.values(scores).reduce((sum, score) => sum + score.passed, 0)
  const failed = Object.values(scores).reduce((sum, score) => sum + score.failed, 0)
  assert.equal(hash(readFileSync(resolve(ROOT, 'lib/area1-m365.ts'), 'utf8')), HELPER_SHA)
  assert.equal(hash(readFileSync(resolve(ROOT, A5_FILE), 'utf8')), A5_SHA)
  console.log('\nGATE CAUSAL NUEVO: baseline fa2 fijo vs proxy REAL actual; NO UI/Production')
  console.table(scores)
  const totals = Object.fromEntries(Object.keys(allStats[0]).map(key => [key, allStats.reduce((sum, stat) => sum + stat[key], 0)]))
  console.log(JSON.stringify({ gate: 'NEW causal ONLY', scheduled, total, passed, failed, base: BASE, baselineSha256: BASE_SHA,
    actualProxySha256: PROXY_SHA, patchSha256: PATCH_SHA, helperSha256: HELPER_SHA, totals,
    a5: { passed: a5ComparisonPassed, baselineCases: a5Contrast.baseline?.cases, actualCases: a5Contrast.actual?.cases,
      baselinePolicyExecutions: a5Contrast.baseline?.policyExecutions, actualPolicyExecutions: a5Contrast.actual?.policyExecutions,
      scope: 'suite A5 original con injectedVMcontext estricto/helper REAL; comparación aislada NO auth PASS' },
    historical: historicalBase0b9, scope: 'proxy completo en VM; no handler/Graph/JWT criptográfico/BD real/UI/Production' }))
  console.log('2 old FAIL no solucionados, NO revalidated: inactivo expected403/observed401; GET /empresas/importar expected403/observed200 baseline y propuesta 0b9. Excluidos del gate causal.')
  console.log('Integridad hashes/aplicación/reversión literal y comparación A5 aislada NO se contabilizan como auth PASS. Sin AST como AuthPASS.')
  console.log(failed === 0 && a5ComparisonPassed ? '0 BLOCK estático en el alcance causal nuevo, NO UI, NO cierre de los 2 FAIL históricos.' : 'BLOCK causal nuevo: consultar FAIL; evidencia histórica intacta.')
  assert.equal(total, scheduled); assert.equal(passed + failed, total)
  assert.equal(scheduled, 43); assert.equal(totals.requests, 43)
  assert.equal(totals.writes, 0); assert.equal(totals.graph, 0); assert.equal(totals.http, 0); assert.equal(totals.signedContexts, 0)
  assert.equal(scores['causal-baseline'].cases, 6); assert.equal(scores['causal-baseline'].dispatches, 0)
  assert.equal(scores['causal-owner'].dispatches, 3); assert.equal(scores['causal-v-nativa'].dispatches, 3)
  assert.equal(scores['readonly-intacto'].dispatches, 0)
  assert.equal(scores['acting-cerrado'].dispatches, 0)
  assert.equal(historicalBase0b9.failed, 2); assert.equal(historicalBase0b9.revalidated, false)
  assert.equal(a5ComparisonPassed, true, 'EXIT0 también requiere comparación A5 original íntegra')
  assert.equal(failed, 0, 'EXIT0 requiere TODOS los gates NUEVOS PASS; NO significa PASS global histórico')
})
