import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import test, { after } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

/**
 * QA causal NUEVA sobre MAIN f67 post-A5. Reutiliza exclusivamente el cargador
 * VM y la construcción de consentimiento del harness Stage; ningún oráculo,
 * hash, suite legacy ni caso histórico FA2 se hereda ni se ejecuta.
 *
 * Ejecutar provisional: node_modules/.bin/tsx scripts/test-area1-crm-production-proxy.ts
 * Ejecutar FINAL: node_modules/.bin/tsx scripts/test-area1-crm-production-proxy.ts --require-applied
 *
 * No modifica runtime, git, variables del host ni BD. No instala, construye,
 * abre navegador ni conecta a red. Env exclusivo de VM, sin secretos del host.
 * 200 + x-middleware-next=1 acredita despacho, NO autenticidad JWT, producción
 * desplegada, SQL real ni integración OAuth real. Auth/ACL/policy/registry reales;
 * sesión, filas, ledger y token Outlook son proveedores sintéticos estrictos.
 * Las lecturas Graph se ejecutan con transporte IN MEMORY, nunca HTTP real.
 */
const ROOT = resolve(dirname(process.argv[1]), '..')
const BASE = 'f67cfbf77ae4532d8369dbcba5dd7eaab455dbcc'
const BASE_SHA = 'fa2d9b6c39c81490a933257898f1e82e9a3e5729133e8741d23d69f744afb1df'
const PROXY_SHA = 'd1173b2fb294b74e100ad8493372c1882af2b3bc791392145cc979c494a922f8'
const HELPER_SHA = '0ada3d9db08d888c0a7c6eb78f8df5913a9b697a3c8fd06ae032cbb6ac8a80dc'
const PATCH_SHA = 'aa9547d8cb49319b44d8713517b451e06f7c3523be1843e3d01653950ca434f6'
const hash = (text: string) => crypto.createHash('sha256').update(text).digest('hex')
const literalPatch = `--- a/proxy.js
+++ b/proxy.js
@@ -4,6 +4,7 @@
 import { highRiskApiRequirement } from './lib/high-risk-api-policy';
 import { hasAltaContractCapability } from './lib/altas/contrato-access';
 import { isM365LegacyLocalActivity, m365LegacyLocalSandboxEnabled, m365LegacyMailRouteFromPath, m365LegacyPendingBody } from './lib/m365-legacy-policy';
+import { m365FichaLecturaRequestAllowed } from './lib/area1-m365';
${' '}
 const SAFE_API_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
 const IMPERSONATION_HEADER = 'x-io-impersonation-context';
@@ -1096,7 +1097,11 @@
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
function literalInMemory(source: string, reverse = false): string {
  const lines = literalPatch.trimEnd().split('\n')
  let result = source, hunks = 0
  for (let index = 2; index < lines.length;) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/.exec(lines[index++])
    assert.ok(header, 'Cabecera de hunk exacto')
    const before: string[] = [], next: string[] = []
    while (index < lines.length && !lines[index].startsWith('@@')) {
      const line = lines[index++]; assert.ok([' ', '-', '+'].includes(line[0]))
      if (line[0] !== '+') before.push(line.slice(1))
      if (line[0] !== '-') next.push(line.slice(1))
    }
    assert.equal(before.length, Number(header[2])); assert.equal(next.length, Number(header[4]))
    const from = (reverse ? next : before).join('\n') + '\n'
    const to = (reverse ? before : next).join('\n') + '\n'
    assert.equal(result.split(from).length, 2, 'Hunk único sobre F67')
    result = result.replace(from, to); hunks++
  }
  assert.equal(hunks, 2); return result
}
assert.equal(hash(literalPatch), PATCH_SHA)
const diskAtStart = readFileSync(resolve(ROOT, 'proxy.js'), 'utf8')
const appliedAtStart = hash(diskAtStart) === PROXY_SHA
assert.ok(appliedAtStart || hash(diskAtStart) === BASE_SHA, 'Proxy debe ser F67 o F67+patch EXACTO')
const proposal = appliedAtStart ? diskAtStart : literalInMemory(diskAtStart)
assert.equal(hash(proposal), PROXY_SHA)
const baseline = appliedAtStart ? literalInMemory(diskAtStart, true) : diskAtStart
assert.equal(hash(baseline), BASE_SHA, 'Baseline F67 fijo, nunca HEAD/FA2')
assert.equal(literalInMemory(baseline), proposal)
const actual = proposal
const requireApplied = process.argv.includes('--require-applied')
const helperSource = readFileSync(resolve(ROOT, 'lib/area1-m365.ts'), 'utf8')
assert.equal(hash(helperSource), HELPER_SHA)
console.log(JSON.stringify({ base: BASE, baselineSha256: BASE_SHA, testedProxySha256: PROXY_SHA,
  helperSha256: HELPER_SHA, mode: appliedAtStart ? 'ARCHIVO REAL APLICADO' : 'PROVISIONAL PROPUESTA EN MEMORIA; NO FINAL PASS', requireApplied }))

const PRODUCTION: Record<string, string | undefined> = {
  AREA4_OWNER_USER_ID: '3', AREA1_M365_SOLO_LECTURA: '1', AREA1_M365_PRODUCCION: '0',
  FINANCE_STAGING_SANDBOX: '0', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  // Sólo forma revisada por predicados puros. No PrismaClient ni conexión: DTO VM.
  DATABASE_URL: 'postgresql://postgres:INERT_NOT_A_CREDENTIAL@yamanote.proxy.rlwy.net:34880/railway?sslmode=require',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  FINANCE_MODEL_PRODUCTION_ENABLED: '0', NODE_ENV: 'test', NEXTAUTH_URL: 'https://www.internetoperadores.com',
  NEXTAUTH_SECRET: 'VM_SYNTHETIC_NOT_A_CREDENTIAL_0123456789abcdefghijklmnopqrstuvwxyz',
  IMPERSONATION_ALLOWED_ACTOR_IDS: '3', IMPERSONATION_PRODUCTION_ENABLED: '1',
}
const ORIGIN = 'https://www.internetoperadores.com'
const EMPRESA_ID = 'cabcdefghijklmnopqrstuvwx'
const EMPRESA = '/api/admin/crm/empresas/' + EMPRESA_ID
const READ = EMPRESA + '/correos-recibidos'
const API_FILE = 'app/api/admin/crm/empresas/[id]/correos-recibidos/route.ts'
const COOKIE = '__Secure-next-auth.session-token'
const SESSION = '11111111-1111-4111-8111-111111111111'
const OWNER = { id: 3, nombre: 'Memory owner', email: 'owner@example.invalid', activo: true, rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], permisosArea4Vivos: true, perfilAsignado: null, grants: [], easyOnly: false }
const sourceSnapshots = new Map<string, string>()
function sourceOf(file: string) {
  const source = readFileSync(resolve(ROOT, file), 'utf8')
  if (!sourceSnapshots.has(file)) sourceSnapshots.set(file, hash(source))
  else assert.equal(hash(source), sourceSnapshots.get(file), 'Runtime estable: ' + file)
  return source
}

const REAL_FILES = new Set([
  'proxy.js', 'lib/area1-m365.ts', 'lib/admin-render-surface.ts', 'lib/altas/contrato-access.ts',
  'lib/area4/approved-roles.ts', 'lib/area4/audit.ts', 'lib/area4/crm-staging-import.ts',
  'lib/area4/draxton-page-contract.ts', 'lib/area4/draxton-page-server.ts', 'lib/area4/policy.ts',
  'lib/area4/request-policy.ts', 'lib/area4/section-assignments.ts', 'lib/area4/section-registry.ts',
  'lib/area4/surface-access-contract.ts', 'lib/area4/surface-access.ts', 'lib/area4/users-proposals.ts',
  'lib/area5/core.ts', 'lib/crm-empresa-actividad-core.ts', 'lib/finanzas/area3-review-confirm-core.ts',
  'lib/finanzas/conciliar-contract.ts', 'lib/finanzas/conciliar-issued-reference-core.ts',
  'lib/finanzas/conciliar-runtime.ts', 'lib/finanzas/easy-access-core.ts', 'lib/finanzas/finance-environment.ts',
  'lib/finanzas/prototype-staging.ts', 'lib/high-risk-api-policy.ts', 'lib/impersonation-context.ts',
  'lib/impersonation-denied-page.ts', 'lib/impersonation-policy.ts', 'lib/impersonation.ts',
  'lib/impuestos/auth-permisos.ts', 'lib/m365-legacy-policy.ts', 'lib/permisos.ts',
  'lib/area4/production-presentation.ts', 'lib/area4/login-return.ts',
  'lib/crm-empresas-auth.ts', 'lib/area1-m365-graph.ts', API_FILE,
])
const compiled = new Map<string, string>()
function transpile(file: string, source: string): string {
  const key = file + ':' + hash(source)
  if (!compiled.has(key)) compiled.set(key, ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText)
  return compiled.get(key)!
}

type FixtureOptions = { apiSession?: any; connection?: Record<string, boolean>; env?: Record<string, string | undefined>; actor?: any; acting?: boolean; consent?: boolean; revokedTemplate?: boolean; badAuditOwner?: boolean }
const allStats: Record<string, number>[] = []
function fixture(mode: 'baseline' | 'actual', options: FixtureOptions = {}) {
  const env = { ...PRODUCTION, ...options.env }
  const stats = { requests: 0, reads: 0, permissionReads: 0, jwtReads: 0, profileReads: 0, writes: 0, graph: 0, http: 0, verifiedLive: 0, actingAudit: 0, signedContexts: 0, scopeSnapshotMocks: 0, apiRequests: 0, tokenDelegations: 0, graphMockReads: 0, sessionReads: 0 }
  allStats.push(stats)
  const faults: string[] = [], errors: string[] = [], actingEvents: any[] = [], graphCalls: any[] = [], tokenCalls: any[] = []
  const context = vm.createContext({ process: { env }, Headers, URL, URLSearchParams, performance,
    TextDecoder, TextEncoder, Request, Response, ReadableStream, Buffer, Uint8Array, ArrayBuffer, atob, AbortSignal,
    console: { error(...args: any[]) { errors.push(args.map(String).join(' ')) }, warn() {}, info() {} },
    async fetch(url: string, init: any) {
      const parsed = new URL(url)
      assert.equal(parsed.origin, 'https://graph.microsoft.com')
      assert.ok(['/v1.0/me/messages', '/v1.0/me/calendarView'].includes(parsed.pathname), 'Sólo Graph delegado /me')
      assert.equal(init.method, 'GET'); assert.equal(init.body, undefined)
      assert.equal(init.headers.Authorization, 'Bearer VM_ONLY_DELEGATED_TOKEN')
      stats.graphMockReads++; graphCalls.push({ path: parsed.pathname, method: init.method })
      return new Response(JSON.stringify({ value: [] }), { status: 200 })
    },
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
    $transaction: forbidWrite, async $queryRaw(query: any) {
      // SQL jamás se ejecuta: DTO de proveedor estricto para la función REAL
      // draxtonReadScopeEvidence de F67. No sustituye su decisión de scope.
      assert.ok(query.strings.join('').includes('AS history'))
      assert.equal(query.values[0], actor.id)
      stats.scopeSnapshotMocks++
      return copy([{ users: [{ ...actor, nombre: actor.nombre || 'Memory reader', email: actor.email || 'reader@example.invalid' }], permissions: [], catalog: [], history: [] }])
    }, $queryRawUnsafe: () => fail('SQL_FORBIDDEN'),
    $executeRaw: forbidWrite, $executeRawUnsafe: forbidWrite,
  }
  database.crmEmpresa = { async findUnique(query: any) {
    assert.equal(query.where.id, EMPRESA_ID)
    assert.ok(query.select.email); assert.ok(query.select.contactos.select.contacto)
    stats.reads++
    return copy({ email: 'client@example.invalid', contactos: [] })
  } }
  for (const model of [database.usuarioAdmin, database.permisoArea, database.permisoUsuario, database.auditoriaPermisosArea4]) {
    for (const method of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']) model[method] = forbidWrite
  }
  const cache = new Map<string, any>()
  let actingProvider: any
  function load(file: string): any {
    if (!REAL_FILES.has(file)) return fail('UNEXPECTED_MODULE:' + file)
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} as any }; cache.set(file, module)
    const source = file === 'proxy.js' ? mode === 'baseline' ? baseline : actual : sourceOf(file)
    const requireInVM = (name: string): any => {
      if (name === 'next/server') return { NextRequest, NextResponse }
      if (name === 'next-auth') return { async getServerSession() {
        stats.sessionReads++
        // Drift sólo DESPUÉS de authorizeCrmEmpresas real; su sesión inicial
        // debe seguir siendo la cuenta viva para alcanzar el check anti-mismatch.
        return copy(options.apiSession !== undefined && stats.sessionReads > 1 ? options.apiSession : actor ? {
          user: { id: String(actor.id), userType: 'admin', email: actor.email || 'reader@example.invalid' },
          ...(options.acting ? { impersonation: { sessionId: SESSION } } : {}),
        } : null)
      } }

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
      if (target === 'lib/auth') return { authOptions: Object.freeze({ syntheticSessionProviderOnly: true }) }
      if (target === 'lib/outlook-user-connection') return {
        async getOutlookConnectionStatus(id: number) {
          assert.equal(id, actor.id)
          return copy({ enabled: true, connected: true, mailRead: true, calendarRead: true, ...options.connection })
        },
        async getOutlookUserAccessToken(id: number, email: string, scope: string) {
          assert.equal(id, actor.id); assert.equal(email, actor.email || 'reader@example.invalid')
          assert.ok(['correo-lectura', 'calendario-lectura'].includes(scope))
          stats.tokenDelegations++; tokenCalls.push({ id, email, scope })
          return { accessToken: 'VM_ONLY_DELEGATED_TOKEN' }
        },
      }
      if (target === 'lib/area1-ficha-cliente') return {
        eventosDeRecibidos(correos: unknown[]) {
          // Transformador de presentación fuera del alcance: la respuesta Graph
          // sintética está vacía, nunca se finge probar el mapeo de mensajes.
          assert.equal(correos.length, 0); return []
        },
      }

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
    stats, faults, errors, actingEvents, graphCalls, tokenCalls, nativeReader,
    core() { return load('lib/area5/core.ts') },
    registry() { return load('lib/area4/section-registry.ts') },
    helper() { return load('lib/area1-m365.ts') },
    async api(path: string = READ) {
      stats.apiRequests++
      return await load(API_FILE).GET(new Request(ORIGIN + path), { params: Promise.resolve({ id: EMPRESA_ID }) }) as NextResponse
    },
    setActor(value: any) { actor = copy(value) },
    async request(path: string, input: { method?: string; headers?: Record<string, string | null>; body?: string; origin?: string; rawUrl?: string; injectedBody?: boolean } = {}) {
      stats.requests++
      const headers = new Headers({ origin: input.origin || ORIGIN, 'sec-fetch-site': 'same-origin' })
      if (actor) headers.set('cookie', `${COOKIE}=${options.acting ? 'vm-verified-acting' : 'vm-verified-native'}`)
      for (const [key, value] of Object.entries(input.headers || {})) value === null ? headers.delete(key) : headers.set(key, value)
      const url = /^https?:/.test(path) ? path : (input.origin || ORIGIN) + path
      const request = new NextRequest(url, { method: input.method || 'GET', headers, ...(input.body === undefined ? {} : { body: input.body }) })
      // Fetch/NextRequest normalizan dot segments y prohíben body en GET.
      // Descriptores propios conservan en este caso de fixture los bytes/raw body
      // originales que el helper REAL debe rechazar, sin cambiar código runtime.
      if (input.rawUrl !== undefined) Object.defineProperty(request, 'url', { value: input.rawUrl })
      if (input.injectedBody) Object.defineProperty(request, 'body', { value: new ReadableStream({ start(controller) { controller.close() } }) })

      let timer: ReturnType<typeof setTimeout> | undefined
      const response = await Promise.race([proxyModule.proxy(request), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('PROXY_TIMEOUT')), 2000)
      })]).finally(() => { if (timer) clearTimeout(timer) })
      void request.body?.cancel().catch(() => undefined)
      return response as NextResponse
    },
  }
}


type Fixture = ReturnType<typeof fixture>
type Input = Parameters<Fixture['request']>[1]
const scores: Record<string, { cases: number; passed: number; failed: number }> = {}
let scheduled = 0
function gate(name: string, group: string, body: () => unknown | Promise<unknown>) {
  scheduled++
  test(name, async () => {
    const score = scores[group] ||= { cases: 0, passed: 0, failed: 0 }; score.cases++
    try { await body(); score.passed++ } catch (error) { score.failed++; throw error }
  })
}
function clean(f: Fixture) {
  assert.deepEqual(f.faults, [], 'Import/proveedor ausente no cuenta como negativa válida')
  assert.deepEqual(f.errors, [], 'Errores atrapados no pueden fingir denegaciones válidas')
  assert.equal(f.stats.writes, 0); assert.equal(f.stats.http, 0); assert.equal(f.stats.graph, 0)
}
async function responseCheck(f: Fixture, response: NextResponse, status: number, dispatch = status === 200) {
  clean(f)
  assert.equal(response.status, status, 'Respuesta REAL: ' + await response.clone().text())
  assert.equal(response.headers.get('x-middleware-next') === '1', dispatch, 'Despacho real, no sólo status')
}
function check(name: string, group: string, mode: 'baseline' | 'actual', path = READ, status = 403,
  options: FixtureOptions = {}, input: Input = {}, native = false,
  extra?: (f: Fixture, response: NextResponse) => unknown | Promise<unknown>) {
  gate(name, group, async () => {
    const f = fixture(mode, options); if (native) f.nativeReader()
    const response = await f.request(path, input)
    await responseCheck(f, response, status)
    await extra?.(f, response)
  })
}
function ast(source: string) { return ts.createSourceFile('proxy.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) }
function findNodes(root: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const results: ts.Node[] = []
  function visit(node: ts.Node) { if (predicate(node)) results.push(node); ts.forEachChild(node, visit) }
  visit(root); return results
}
gate('INTEGRIDAD, NO auth: dos hunks exactos; quitar CRM recupera F67 byte a byte; AST dos !payrollSyncAllowed', 'integridad-no-auth', () => {
  assert.equal(literalInMemory(proposal, true), baseline)
  assert.equal(literalInMemory(baseline), proposal)
  const condition = 'externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed'
  for (const source of [baseline, proposal]) {
    assert.equal(source.split(condition).length - 1, 2, 'AMBAS condiciones A5: POST legacy Y final')
    const parsed = ast(source)
    const sync = findNodes(parsed, node => ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'payrollSyncAllowed')
    assert.equal(sync.length, 1)
    assert.ok(sync[0].getText(parsed).includes("path === '/api/admin/nominas/sync'"))
    assert.ok(sync[0].getText(parsed).includes("request.method === 'GET' || request.method === 'POST'"))
    const branches = findNodes(parsed, node => ts.isIfStatement(node) && node.expression.getText(parsed).startsWith(condition))
    assert.equal(branches.length, 2)
    assert.ok((branches[0] as ts.IfStatement).expression.getText(parsed).includes("request.method === 'POST' && m365LegacyMailRouteFromPath(path)"))
  }
  assert.ok(proposal.includes(condition + ' && !crmOutlookReadAllowed) return blockedBoundary('))
  const readonly = (text: string) => text.slice(text.indexOf('  // Production deployment window:'), text.indexOf('  // Rutas internas de alto riesgo fuera de Finanzas:'))
  assert.ok(readonly(baseline).length > 500); assert.equal(readonly(proposal), readonly(baseline))
  const parsed = ast(proposal)
  const exemption = findNodes(parsed, node => ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'crmOutlookReadAllowed')
  assert.equal(exemption.length, 1)
  assert.equal((exemption[0] as ts.VariableDeclaration).initializer?.getText(parsed), '!trustedHeaders.has(IMPERSONATION_HEADER)\n      && !request.headers.has(EXPECTED_IMPERSONATION_SESSION_HEADER)\n      && m365FichaLecturaRequestAllowed(request)')
})

gate('HELPER MAIN actual: Production writers apagados por defecto; refresh writer conserva scopes históricos', 'helper-runtime', () => {
  const f = fixture('actual'); const helper = f.helper()
  assert.equal(helper.m365SoloLecturaConfigurado({ AREA1_M365_SOLO_LECTURA: '1' }), true)
  assert.equal(helper.m365SoloLecturaConfigurado({ AREA1_M365_SOLO_LECTURA: ' 1' }), false)
  assert.equal(helper.m365Habilitado({ VERCEL_ENV: 'production' }), false)
  assert.equal(helper.m365Habilitado({ VERCEL_ENV: 'production', AREA1_M365_SOLO_LECTURA: '1' }), false)
  assert.equal(helper.m365LecturaHabilitada({ VERCEL_ENV: 'production', AREA1_M365_SOLO_LECTURA: '1' }), true)
  assert.equal(helper.scopesParaRenovar('Mail.Read Calendars.Read', 'correo'), 'offline_access User.Read')
  // Contrato MAIN documentado: loop Calendario + Correo para writer,
  // aun si necesidad=correo. No heredar el loop extendido Read de Stage.
  assert.equal(helper.scopesParaRenovar('Mail.Send Mail.ReadWrite Calendars.ReadWrite', 'correo'), 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite')
  clean(f)
})

for (const query of ['', '?tipo=correo', '?tipo=reuniones']) {
  for (const native of [false, true]) {
    const who = native ? 'V exacta con consentimiento nativo' : 'owner vivo'
    check(`F67 ${who} ${query || 'default'}: bloqueado externo 403`, 'causal-baseline-F67', 'baseline', READ + query, 403, {}, {}, native)
    check(`PROPUESTA ${who} ${query || 'default'}: despacho 200`, native ? 'causal-consentimiento-real' : 'causal-owner', 'actual', READ + query, 200,
      {}, {}, native, f => { assert.ok(f.stats.reads > 0); assert.ok(f.stats.jwtReads > 1) })
  }
}
for (const origin of [ORIGIN, 'https://staging.internetoperadores.com']) {
  check(`HTTPS canonical ${origin}: origen exacto`, 'transporte-runtime', 'actual', READ, 200, {}, { origin })
  check(`HTTPS canonical ${origin}: Origin ausente, Sec-Fetch-Site same-origin`, 'transporte-runtime', 'actual', READ, 200, {}, { origin, headers: { origin: null } })
}
for (const value of ['0', ' 1', '1 ']) {
  check(`Flag literal ${JSON.stringify(value)} NO excepción`, 'negativas-runtime', 'actual', READ, 403, { env: { AREA1_M365_SOLO_LECTURA: value } })
}
for (const method of ['POST', 'HEAD']) check(`${method} NO excepción`, 'negativas-runtime', 'actual', READ, 403, {}, { method })
for (const path of [EMPRESA + '/enviar-correo', READ + '/sync']) check('Vecino NO excepción ' + path, 'negativas-runtime', 'actual', path)
check('GET con body no NULL NO excepción (Request descriptor de fixture, proxy/helper reales)', 'negativas-runtime', 'actual', READ, 403, {}, { injectedBody: true })
for (const query of ['?tipo=correo&tipo=correo', '?tipo=correo&tipo=reuniones', '?tipo=reuniones&extra=1', '?usuarioId=3', '?tipo=Correo', '#fragment']) {
  check('Query/hash NO excepción ' + query, 'negativas-runtime', 'actual', READ + query)
}
for (const [name, headers] of [
  ['next-action', { 'next-action': 'fixture-action' }],
  ['bad Origin', { origin: 'https://evil.example.invalid' }],
  ['Origin alias no canonical', { origin: ORIGIN + '/' }],
  ['Sec-Fetch-Site ausente', { 'sec-fetch-site': null }],
  ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }],
  ['Sec-Fetch-Site same-site', { 'sec-fetch-site': 'same-site' }],
  ['expected acting sin claims', { 'x-io-acting-session': SESSION }],
] as const) check(name + ' NO excepción', 'negativas-runtime', 'actual', READ, 403, {}, { headers })
for (const path of [READ.replace('/crm/', '/%63rm/'), READ.replace(EMPRESA_ID, 'cabc%2Fdef'), READ.replace('correos-recibidos', '%63orreos-recibidos')]) {
  check('Raw encoding NO excepción ' + path, 'negativas-runtime', 'actual', path)
}
check('Raw dotsegment no coincide con path normalizado: NO excepción', 'negativas-runtime', 'actual', READ, 403, {}, { rawUrl: ORIGIN + '/api/admin/crm/empresas/no/../' + EMPRESA_ID + '/correos-recibidos' })
for (const origin of ['https://evil.example.invalid', 'http://www.internetoperadores.com']) {
  check('Host/protocol NO excepción ' + origin, 'negativas-runtime', 'actual', READ, 403, {}, { origin })
}
check('Cabecera CLIENTE acting-context se elimina, no fabrica autoridad trusted', 'transporte-runtime', 'actual', READ, 200,
  {}, { headers: { 'x-io-impersonation-context': 'UNTRUSTED_NOT_A_SIGNATURE' } }, false,
  (_f, response) => assert.equal(response.headers.get('x-middleware-request-x-io-impersonation-context'), null))
check('Actuación ledger/policy REAL: 403, sin firma ni despacho', 'acting-runtime', 'actual', READ, 403, { acting: true }, {}, true,
  (f, response) => {
    assert.equal(f.stats.verifiedLive, 1); assert.equal(f.stats.actingAudit, 1)
    assert.equal(f.actingEvents[0].detail.code, 'IMPERSONATION_ROUTE_DENIED')
    assert.equal(f.stats.signedContexts, 0)
    assert.equal(response.headers.get('x-middleware-request-x-io-impersonation-context'), null)
  })
for (const disabled of ['0', '1']) for (const query of ['', '?tipo=correo', '?tipo=reuniones']) {
  check(`FINANCE_DEPLOYMENT_READ_ONLY=1 external=${disabled} ${query || 'default'}: NO bypass 403`, 'readonly-finance-runtime', 'actual', READ + query, 403,
    { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: disabled } }, {}, false,
    async (_f, response) => assert.equal((await response.clone().json()).codigo, 'FINANCE_DEPLOYMENT_READ_ONLY'))
}
check('Sesión ausente alcanza y conserva 401 nativo', 'acl-runtime', 'actual', READ, 401, { actor: null })
check('Usuario adoptado sin V: 403 nativo, sin Auth mock permisivo', 'acl-runtime', 'actual', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [] } })
check('V sin consentimiento personal: 403 nativo', 'acl-runtime', 'actual', READ, 403, { consent: false }, {}, true)
check('V con plantilla revocada: 403 nativo', 'acl-runtime', 'actual', READ, 403, { revokedTemplate: true }, {}, true)
check('V con auditoría de otro actor: 403 nativo', 'acl-runtime', 'actual', READ, 403, { badAuditOwner: true }, {}, true)
check('Grant padre admin.crm no autoriza superficie nueva', 'acl-runtime', 'actual', READ, 403,
  { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [{ codigo: 'admin.crm', lectura: true, escritura: false, confirmar: false, exportar: false }] } })
check('Perfil mínimo vivo conserva intersección: 403', 'acl-runtime', 'actual', READ, 403,
  { actor: { ...OWNER, easyOnly: true }, env: { FINANCE_MODEL_PRODUCTION_ENABLED: '1' } })

// Contrastes pequeños al proxy COMPLETO, no suites legacy policy ni A5 aislada.
// Mocks sólo de filas/sesiones; core, registry y decisiones nativas REALES.
type Contrast = { name: string; path: string; method?: string; status: number; options?: FixtureOptions }
const contrasts: Contrast[] = [
  { name: 'A5 sync GET owner vivo', path: '/api/admin/nominas/sync', status: 200 },
  { name: 'A5 sync POST owner vivo', path: '/api/admin/nominas/sync', method: 'POST', status: 200 },
  { name: 'A5 sync HEAD no recibe excepción', path: '/api/admin/nominas/sync', method: 'HEAD', status: 403 },
  { name: 'A5 sync GET sin sesión', path: '/api/admin/nominas/sync', status: 401, options: { actor: null } },
  { name: 'A5 payroll propio GET superficie nativa', path: '/api/empleado/nominas', status: 200 },
  { name: 'A5 documento propio GET superficie nativa', path: '/api/empleado/nominas/documento/AbCd!_.~-2026', status: 200 },
  { name: 'A5 documento IO readonly guarda nativa NO bypass', path: '/api/empleado/nominas/documento/AbCd!_.~-2026', status: 403, options: { env: { IO_PRODUCTION_READ_ONLY: '1' } } },
  { name: 'A5 sync readonly financiero', path: '/api/admin/nominas/sync', method: 'POST', status: 403, options: { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } } },
  { name: 'Finance GET cuentas owner', path: '/api/admin/finanzas/cuentas', status: 200 },
  { name: 'Finance POST auto siempre bloqueado', path: '/api/admin/finanzas/conciliacion/auto', method: 'POST', status: 409 },
  { name: 'Finance GET sync externo', path: '/api/admin/finanzas/sincronizar-onedrive', status: 403 },
  { name: 'Finance readonly POST cuentas', path: '/api/admin/finanzas/cuentas', method: 'POST', status: 403, options: { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } } },
  { name: 'Legacy pending POST conserva rama A5 previa', path: '/api/admin/leads/42/enviar-email', method: 'POST', status: 503, options: { env: { M365_LEGACY_LEADS_MAIL_ENABLED: '1' } } },
  { name: 'IO readonly no permite vecino correo', path: EMPRESA + '/enviar-correo', method: 'POST', status: 403, options: { env: { IO_PRODUCTION_READ_ONLY: '1' } } },
  { name: 'IO readonly no permite sync financiero', path: '/api/admin/finanzas/sincronizar-onedrive', method: 'POST', status: 403, options: { env: { IO_PRODUCTION_READ_ONLY: '1' } } },
]
const contrastObserved: any[] = []
for (const entry of contrasts) gate('F67 vs propuesta: ' + entry.name, 'contraste-A5-finanzas-runtime', async () => {
  const results: any[] = []
  for (const mode of ['baseline', 'actual'] as const) {
    const f = fixture(mode, entry.options)
    const registry = f.registry()
    assert.ok(registry.area4RegisteredSurface('/api/admin/nominas/sync', 'api'))
    const core = f.core()
    assert.equal(core.esRevisor('victor@internetoperadores.com'), true)
    assert.equal(core.esRevisor('reader@example.invalid'), false)
    const response = await f.request(entry.path, { method: entry.method || 'GET' })
    await responseCheck(f, response, entry.status)
    results.push({ status: response.status, dispatch: response.headers.get('x-middleware-next'), body: await response.clone().text() })
  }
  assert.deepEqual(results[1], results[0], 'Despacho Y cuerpo baseline/propuesta iguales')
  contrastObserved.push({ name: entry.name, ...results[0] })
})

// IO_PRODUCTION_READ_ONLY en MAIN NO es una barrera global de lecturas CRM.
// No inventar un 403 ni atribuir a esta propuesta un endurecimiento inexistente.
// Se prueba paridad del contrato de lectura, más cierres reales de vecinos arriba.
gate('IO_PRODUCTION_READ_ONLY: contrato MAIN permite CRM GET; NO declararlo gate global', 'readonly-io-alcance', async () => {
  for (const [mode, external] of [['baseline', '0'], ['actual', '1']] as const) {
    const f = fixture(mode, { env: { IO_PRODUCTION_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: external } })
    await responseCheck(f, await f.request(READ), 200)
  }
})

for (const [query, scope, endpoint] of [
  ['', 'correo-lectura', '/v1.0/me/messages'],
  ['?tipo=correo', 'correo-lectura', '/v1.0/me/messages'],
  ['?tipo=reuniones', 'calendario-lectura', '/v1.0/me/calendarView'],
] as const) gate(`PROXY + API REAL delegan sólo usuario actual /me ${query || 'default'}`, 'api-delegada-runtime', async () => {
  const f = fixture('actual')
  await responseCheck(f, await f.request(READ + query), 200)
  const response = await f.api(READ + query)
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.deepEqual(await response.json().then(x => x.eventos), [])
  assert.equal(f.stats.tokenDelegations, 1); assert.equal(f.stats.graphMockReads, 1)
  assert.equal(f.tokenCalls[0].id, OWNER.id); assert.equal(f.tokenCalls[0].email, OWNER.email)
  assert.equal(f.tokenCalls[0].scope, scope); assert.equal(f.graphCalls[0].path, endpoint)
  assert.ok(f.stats.sessionReads >= 2); assert.ok(f.stats.reads > 3)
  clean(f)
})
const apiNegatives = [
  { name: 'sin sesión', options: { actor: null }, status: 401 },
  { name: 'usuario inactivo: contrato nativo MAIN 401', options: { actor: { ...OWNER, activo: false } }, status: 401 },
  { name: 'usuario sin permiso nativo', options: { actor: { ...OWNER, id: 19, rol: 'EMPLEADO', roles: ['EMPLEADO'], grants: [] } }, status: 403 },
  { name: 'actuación identificable', options: { acting: true }, status: 403 },
  { name: 'sesión distinta del autorizado', options: { apiSession: { user: { id: '19', userType: 'admin', email: OWNER.email } } }, status: 403 },
  { name: 'sin permiso Mail.Read', options: { connection: { mailRead: false } }, status: 409 },
  { name: 'sin permiso Calendars.Read', options: { connection: { calendarRead: false } }, status: 409, query: '?tipo=reuniones' },
  { name: 'query extra', options: {}, status: 400, query: '?tipo=correo&extra=1' },
  { name: 'query duplicada', options: {}, status: 400, query: '?tipo=correo&tipo=correo' },
  { name: 'flag lectura0 + writers0', options: { env: { AREA1_M365_SOLO_LECTURA: '0' } }, status: 404 },
] satisfies { name: string; options: FixtureOptions; status: number; query?: string }[]
for (const entry of apiNegatives) gate('API REAL niega antes de token/Graph: ' + entry.name, 'api-negativas-runtime', async () => {
  const f = fixture('actual', entry.options)
  const response = await f.api(READ + (entry.query || ''))
  assert.equal(response.status, entry.status, await response.clone().text())
  assert.equal(f.stats.tokenDelegations, 0); assert.equal(f.stats.graphMockReads, 0)
  clean(f)
})

gate('ARCHIVO FINAL: --require-applied exige patch real al comienzo Y al final', 'archivo-final', () => {
  const final = readFileSync(resolve(ROOT, 'proxy.js'), 'utf8')
  if (requireApplied) {
    assert.equal(appliedAtStart, true, 'No final PASS mientras padre no aplique proxy')
    assert.equal(hash(final), PROXY_SHA, 'Final exige archivo real exacto aplicado')
  } else {
    assert.ok([BASE_SHA, PROXY_SHA].includes(hash(final)))
  }
})
after(() => {
  const total = Object.values(scores).reduce((n, s) => n + s.cases, 0)
  const passed = Object.values(scores).reduce((n, s) => n + s.passed, 0)
  const failed = Object.values(scores).reduce((n, s) => n + s.failed, 0)
  const totals = Object.fromEntries(Object.keys(allStats[0]).map(key => [key, allStats.reduce((sum, s) => sum + s[key], 0)]))
  const finalHash = hash(readFileSync(resolve(ROOT, 'proxy.js'), 'utf8'))
  for (const [file, digest] of sourceSnapshots) assert.equal(hash(readFileSync(resolve(ROOT, file), 'utf8')), digest, 'Runtime permanece intacto: ' + file)
  assert.equal(hash(readFileSync(resolve(ROOT, 'lib/area1-m365.ts'), 'utf8')), HELPER_SHA)
  assert.equal(totals.writes, 0); assert.equal(totals.http, 0); assert.equal(totals.graph, 0); assert.equal(totals.signedContexts, 0)
  assert.equal(total, scheduled); assert.equal(passed + failed, total)
  const finalEligible = requireApplied && appliedAtStart && finalHash === PROXY_SHA && failed === 0
  console.table(scores)
  console.log('QA_CRM_PROD_RESULT=' + JSON.stringify({ base: BASE, baselineSha256: BASE_SHA, testedProxySha256: PROXY_SHA,
    helperSha256: HELPER_SHA, patchSha256: PATCH_SHA, total, passed, failed, scheduled, totals, finalEligible,
    mode: appliedAtStart ? 'REAL FILE APPLIED' : 'PROVISIONAL IN MEMORY; NOT FINAL PASS', requireApplied,
    finalDiskSha256: finalHash, contrastObserved, sourceSnapshots: Object.fromEntries(sourceSnapshots),
    limits: ['No JWT/JWE cryptographic verification: strict synthetic session provider', 'No SQL/HTTP/OAuth/Graph live or real database',
      'Graph code real; GET /me transport mocked empty; event presentation mapper stubbed only for empty list',
      'IO_PRODUCTION_READ_ONLY is NOT a global CRM GET barrier in MAIN; no new writer/neighbor exception',
      'AST/hash/reversal are integrity only, not auth evidence', 'No legacy policies, FA2 historical suite, UI, build or deployed Production validation'] }))
  console.log(finalEligible ? 'FINAL PASS: proxy REAL aplicado; sólo alcance QA local causal descrito.' : 'PROVISIONAL/BLOCK: NO FINAL PASS. Consultar modo, --require-applied y FAIL.')
  assert.equal(failed, 0, 'No reinterpretar FAIL como PASS')
})
