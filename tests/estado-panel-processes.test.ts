import assert from 'node:assert/strict'
import * as deadline from '../lib/estado-panel/read-deadline'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {
  readProcessStatusesFromSources, safeProcessError, statusFromExecution, statusFromOneDrive,
  type ExecutionReceipt, type OneDriveExecutionReceipt, type ProcessStatusSources,
} from '../lib/estado-panel/processes'

// These tests never import the real Prisma module, inspect .env, connect to a DB,
// invoke a route/provider/sync, call Graph/ISP or send messages.
const NOW = new Date('2026-12-24T12:00:00.000Z')
const recent = '2026-12-24T03:05:00.000Z'
const ispReceipt = (extra: Partial<ExecutionReceipt> = {}): ExecutionReceipt => ({ executedAt: recent, state: 'COMPLETADO', rows: 0, ...extra })
const driveReceipt = (extra: Partial<OneDriveExecutionReceipt> = {}): OneDriveExecutionReceipt => ({
  status: 'COMPLETED', processed: 0, errores: 0, lastError: null,
  startedAt: '2026-12-24T01:05:00.000Z', finishedAt: '2026-12-24T01:10:00.000Z', ...extra,
})
const sources = (extra: Partial<ProcessStatusSources> = {}): ProcessStatusSources => ({
  ispDaily: async () => ispReceipt(), monthlyClose: async () => ispReceipt({ month: '2026-11', rows: undefined }),
  oneDrive: async () => driveReceipt(), ...extra,
})
const get = (items: Awaited<ReturnType<typeof readProcessStatusesFromSources>>, id: string) => {
  const item = items.find(item => item.id === id)
  assert.ok(item, id)
  return item
}

test('sin registro no equivale a éxito: los seis procesos muestran Sin datos y rows=null', async () => {
  const items = await readProcessStatusesFromSources({ ispDaily: async () => null, monthlyClose: async () => null, oneDrive: async () => null }, NOW)
  assert.equal(items.length, 6)
  assert.equal(new Set(items.map(item => item.id)).size, 6)
  for (const item of items) {
    assert.equal(item.result, 'Sin datos', item.id)
    assert.equal(item.light, 'amber', item.id)
    assert.equal(item.lastRunAt, null, item.id)
    assert.equal(item.processedRows, null, item.id)
    assert.equal(item.error, null, item.id)
    assert.match(item.detail, /Sin datos/)
    assert.ok(item.evidence)
  }
})

test('lectores sin recibo propio no heredan el éxito de ISP diario ni OneDrive', async () => {
  const items = await readProcessStatusesFromSources(sources(), NOW)
  for (const id of ['isp-read', 'confirming-reader', 'payroll-sync']) {
    assert.equal(get(items, id).result, 'Sin datos')
    assert.equal(get(items, id).lastRunAt, null)
    assert.equal(get(items, id).processedRows, null)
    assert.equal(get(items, id).light, 'amber')
  }
  assert.equal(get(items, 'isp-daily-import').light, 'green')
  assert.equal(get(items, 'onedrive-invoice-reader').light, 'green')
})

test('cero procesado legítimo se conserva y no se transforma en null', () => {
  for (const item of [statusFromExecution('isp-daily-import', ispReceipt(), NOW), statusFromOneDrive(driveReceipt(), NOW)]) {
    assert.equal(item.processedRows, 0)
    assert.equal(item.light, 'green')
    assert.equal(item.result, 'Correcto')
  }
})

test('contador ausente, negativo, decimal o texto no fabrica un cero', () => {
  for (const rows of [undefined, null, '0', -1, 1.5, Number.NaN, Infinity]) {
    assert.equal(statusFromExecution('isp-daily-import', ispReceipt({ rows }), NOW).processedRows, null)
  }
})

test('obsolescencia diaria: reciente verde, primera ventana perdida ámbar, segunda roja', () => {
  const cases = [
    ['2026-12-23T06:00:00.000Z', 'green'], // exact 30h tolerance boundary
    ['2026-12-23T05:59:59.000Z', 'amber'],
    ['2026-12-22T06:00:00.000Z', 'amber'], // exact 54h boundary
    ['2026-12-22T05:59:59.000Z', 'red'],
  ] as const
  for (const [at, light] of cases) {
    const daily = statusFromExecution('isp-daily-import', ispReceipt({ executedAt: at }), NOW)
    const drive = statusFromOneDrive(driveReceipt({ startedAt: at, finishedAt: at }), NOW)
    assert.equal(daily.light, light)
    assert.equal(drive.light, light)
    assert.equal(daily.lastRunAt, at)
    assert.equal(daily.result, 'Correcto', 'un éxito antiguo conserva su resultado histórico')
    if (light !== 'green') assert.match(daily.detail, /antiguo/)
  }
})

test('resultado parcial, provisional, revisión, bloqueo o desconocido nunca se vuelve verde', () => {
  for (const state of ['PARCIAL', 'PROVISIONAL', 'REVISION', 'BLOQUEADO', 'INICIADO', 'OK', null, 'postgres://SECRET']) {
    const item = statusFromExecution('isp-daily-import', ispReceipt({ state }), NOW)
    assert.equal(item.light, 'amber')
    assert.equal(JSON.stringify(item).includes('SECRET'), false)
  }
})

test('una fecha ausente, inválida o futura no acredita un éxito reciente', () => {
  for (const executedAt of [null, 'not-a-date', '2026-12-25T12:00:00.000Z']) {
    const item = statusFromExecution('isp-daily-import', ispReceipt({ executedAt }), NOW)
    assert.equal(item.light, 'amber')
  }
  assert.equal(statusFromOneDrive(driveReceipt({ finishedAt: null }), NOW).light, 'amber')
})

test('error español cerrado y redactado: nunca salen secretos, DSN, traza ni mensaje raw', () => {
  const raw = 'postgresql://admin:VERY_SECRET@db.internal/railway?ssl=true\nBearer HIDDEN_TOKEN\n at query (/private/server.ts:17)'
  const cases: unknown[] = [raw, new Error(raw), { code: raw, message: raw }, { code: 'UNRECOGNIZED_SECRET', message: raw }, { message: raw, diagnostic: raw }, Object.create(null), '__proto__']
  for (const error of cases) {
    assert.equal(safeProcessError(error), 'No se pudo completar la operación. Pide a una persona autorizada que revise el detalle del error.')
  }
  assert.equal(safeProcessError({ code: 'P1001', message: raw }), 'No se puede conectar para consultar los resultados.')
  const item = statusFromExecution('isp-daily-import', ispReceipt({ state: 'ERROR', errorCode: raw }), NOW)
  assert.equal(item.light, 'red')
  assert.doesNotMatch(JSON.stringify(item), /VERY_SECRET|HIDDEN_TOKEN|postgresql|db\.internal|private\/server|UNRECOGNIZED_SECRET/)
  assert.equal(statusFromExecution('isp-daily-import', ispReceipt({ state: 'BLOQUEADO', errorCode: 'SYNC_EXPLICIT_APPROVAL_REQUIRED' }), NOW).error, 'La importación ISP no tiene aprobación explícita.')
})

test('fuente caída se contiene por proceso, sin ocultar las otras fuentes', async () => {
  const items = await readProcessStatusesFromSources(sources({ ispDaily: async () => { throw new Error('postgres://SECRET@private') } }), NOW)
  const unavailable = get(items, 'isp-daily-import')
  assert.equal(unavailable.result, 'No se pudo consultar')
  assert.equal(unavailable.light, 'amber')
  assert.equal(unavailable.lastRunAt, null)
  assert.equal(unavailable.processedRows, null)
  assert.equal(get(items, 'onedrive-invoice-reader').light, 'green')
  assert.equal(get(items, 'monthly-close').light, 'green')
  assert.doesNotMatch(JSON.stringify(items), /SECRET|postgres:\/\/|@private/)
})

test('cierre mensual usa día 5 de Madrid y mes cubierto, no umbral fijo de 24 horas', () => {
  const close = (month: string, now: string) => statusFromExecution('monthly-close', ispReceipt({ executedAt: '2026-11-05T03:05:00.000Z', month, rows: undefined }), new Date(now))
  assert.equal(close('2026-10', '2026-12-04T12:00:00.000Z').light, 'green')
  assert.equal(close('2026-10', '2026-12-04T23:00:00.000Z').light, 'amber', 'ya es el día 5 en Madrid')
  assert.equal(close('2026-09', '2026-12-24T12:00:00.000Z').light, 'red')
  assert.equal(close('2026-12', '2026-12-24T12:00:00.000Z').light, 'amber')
  assert.equal(close('2026-13', '2026-12-24T12:00:00.000Z').light, 'amber')
  assert.equal(close('2026-10', '2026-12-04T12:00:00.000Z').processedRows, null)
})

test('cola, cancelación y ejecución en curso no son éxito ni usan la fecha de solicitud', () => {
  for (const status of ['QUEUED', 'RUNNING', 'CANCEL_REQUESTED', 'CANCELLED', 'UNKNOWN']) {
    const item = statusFromOneDrive(driveReceipt({ status, startedAt: null, finishedAt: null }), NOW)
    assert.equal(item.light, 'amber')
    assert.equal(item.lastRunAt, null)
    assert.notEqual(item.result, 'Correcto')
  }
})

test('OneDrive con errores, contador inconsistente o error residual no se pinta verde', () => {
  for (const extra of [{ status: 'FAILED' }, { status: 'COMPLETED_WITH_ERRORS' }, { errores: 1 }, { errores: null }, { lastError: 'P1001' }]) {
    const item = statusFromOneDrive(driveReceipt(extra), NOW)
    assert.notEqual(item.light, 'green')
  }
})

const source = readFileSync(new URL('../lib/estado-panel/processes.ts', import.meta.url), 'utf8')

/** Execute the actual adapter with synthetic module imports; real imports fail closed. */
function adapterHarness(options: { isp?: ExecutionReceipt | null; close?: ExecutionReceipt | null; drive?: OneDriveExecutionReceipt | null; driveHistory?: Array<OneDriveExecutionReceipt & { createdAt: string }>; guardFailure?: boolean; rentabilidadGuardFailure?: boolean; importFailure?: boolean; driveFailure?: boolean } = {}) {
  const reads: string[] = [], guards: string[] = [], driveQueries: any[] = []
  const prisma = {
    async $queryRaw(strings: TemplateStringsArray) {
      const sql = strings.join('?').replace(/\s+/g, ' ').trim()
      assert.match(sql, /^SELECT /)
      assert.match(sql, /ORDER BY created_at DESC, id DESC LIMIT 1$/)
      assert.doesNotMatch(sql, /INSERT|UPDATE|DELETE|\bSELECT \*\b|source_hash|actor_id|snapshot/)
      assert.doesNotMatch(sql, /WHERE[^]*estado\s*=/, 'no filtrar éxitos antes de elegir el último intento')
      reads.push(sql)
      assert.ok(guards.includes('finance'))
      assert.ok(guards.includes('rentabilidad'))
      if (sql.includes("process='ISP_DAILY'")) return options.isp === null ? [] : [options.isp ?? ispReceipt()]
      assert.ok(sql.includes("process='MONTHLY_CLOSE'"))
      return options.close === null ? [] : [options.close ?? ispReceipt({ month: '2026-11' })]
    },
    financeSyncJobP2: {
      async findMany(query: any) {
        assert.ok(guards.includes('finance'))
        driveQueries.push(query)
        if (options.driveFailure) throw new Error('postgres://SECRET@unavailable')
        if (options.driveHistory) {
          assert.equal(query.where.startedAt.not, null)
          return options.driveHistory.filter(row => row.startedAt !== null)
            .sort((a, b) => new Date(b.startedAt!).getTime() - new Date(a.startedAt!).getTime())
            .slice(0, query.take)
        }
        return options.drive === null ? [] : [options.drive ?? driveReceipt()]
      },
    },
  }
  const module = { exports: {} as any }
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
  const require = (name: string) => {
    if (name === './read-deadline') return deadline
    if (name === '@/lib/prisma') {
      if (options.importFailure) throw new Error('Staging bloqueado con SECRET que no debe salir')
      return { prisma }
    }
    if (name === '@/lib/finanzas/finance-runtime-safety') return { assertFinanceRuntimeReady: async (database: unknown) => {
      assert.equal(database, prisma)
      guards.push('finance')
      if (options.guardFailure) throw new Error('FINANCE_RUNTIME_NOT_APPROVED')
    } }
    if (name === '@/lib/rentabilidad/store') return { assertRentabilidadReadIdentity: async (database: unknown) => {
      assert.equal(database, prisma)
      guards.push('rentabilidad')
      if (options.rentabilidadGuardFailure) throw new Error('RENTABILIDAD_READ_CONFIGURATION_REQUIRED')
    } }
    throw new Error(`Importación no autorizada en prueba offline: ${name}`)
  }
  vm.runInNewContext(code, { module, exports: module.exports, require, Date, Intl }, { filename: 'estado-panel-processes.synthetic.cjs' })
  return { run: () => module.exports.readProcessStatuses(NOW) as ReturnType<typeof readProcessStatusesFromSources>, reads, guards, driveQueries }
}

test('adaptadores reales: SELECT mínimo y LIMIT 1; OneDrive take=1, orden total y select mínimo', async () => {
  const h = adapterHarness()
  const items = await h.run()
  assert.equal(items.length, 6)
  assert.equal(h.reads.length, 2)
  assert.equal(h.driveQueries.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(h.driveQueries[0])), {
    where: { source: 'ONEDRIVE', startedAt: { not: null } }, orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], take: 1,
    select: { status: true, processed: true, errores: true, lastError: true, startedAt: true, finishedAt: true },
  })
  assert.equal(h.reads.some(sql => sql.includes('finance_sync_daily_receipts_p2')), false)
  assert.match(get(items, 'isp-daily-import').evidence, /no finance-sync-daily/)
})

test('última ejecución fallida no queda enmascarada por un éxito anterior', async () => {
  // SQL/mock returns the most recent receipt, a failure. The actual query must
  // not request only COMPLETED rows or choose an older successful job by updatedAt.
  const h = adapterHarness({ isp: ispReceipt({ state: 'ERROR', errorCode: 'ISP_SOURCE_READ_FAILED', rows: 0 }), drive: driveReceipt({ status: 'FAILED', lastError: 'RETRY_EXHAUSTED' }) })
  const items = await h.run()
  assert.equal(get(items, 'isp-daily-import').result, 'Error')
  assert.equal(get(items, 'isp-daily-import').light, 'red')
  assert.equal(get(items, 'isp-daily-import').processedRows, 0)
  assert.equal(get(items, 'onedrive-invoice-reader').result, 'Error')
  assert.equal(get(items, 'onedrive-invoice-reader').light, 'red')
  assert.equal(h.driveQueries[0].where.status, undefined)
  assert.equal(h.reads.some(sql => /COMPLETADO|COMPLETED/.test(sql)), false)
})

test('solicitud OneDrive en cola no tapa la última ejecución real ni mezcla sus cifras', async () => {
  const items = await adapterHarness({ driveHistory: [
    { ...driveReceipt({ status: 'QUEUED', startedAt: null, finishedAt: null, processed: 0 }), createdAt: '2026-12-24T10:00:00Z' },
    { ...driveReceipt({ status: 'FAILED', processed: 7, lastError: 'RETRY_EXHAUSTED', startedAt: '2026-12-24T08:00:00Z', finishedAt: '2026-12-24T08:30:00Z' }), createdAt: '2026-12-24T07:55:00Z' },
    { ...driveReceipt({ processed: 19 }), createdAt: '2026-12-24T01:00:00Z' },
  ] }).run()
  const latest = get(items, 'onedrive-invoice-reader')
  assert.equal(latest.result, 'Error')
  assert.equal(latest.light, 'red')
  assert.equal(latest.processedRows, 7)
  assert.equal(latest.lastRunAt, '2026-12-24T08:30:00.000Z')
  assert.match(latest.evidence, /Excluye solicitudes no iniciadas/)
})

test('solo solicitudes OneDrive no iniciadas no equivalen a una ejecución con cero filas', async () => {
  const items = await adapterHarness({ driveHistory: [
    { ...driveReceipt({ status: 'QUEUED', startedAt: null, finishedAt: null, processed: 0 }), createdAt: '2026-12-24T10:00:00Z' },
  ] }).run()
  const latest = get(items, 'onedrive-invoice-reader')
  assert.equal(latest.result, 'Sin datos')
  assert.equal(latest.light, 'amber')
  assert.equal(latest.processedRows, null)
  assert.equal(latest.lastRunAt, null)
})

test('guardia nativa financiera falla cerrada antes de cualquier consulta de ejecuciones', async () => {
  const h = adapterHarness({ guardFailure: true })
  const items = await h.run()
  assert.equal(h.reads.length, 0)
  assert.equal(h.driveQueries.length, 0)
  for (const id of ['isp-daily-import', 'onedrive-invoice-reader', 'monthly-close']) {
    assert.equal(get(items, id).result, 'No se pudo consultar')
    assert.equal(get(items, id).error, 'No se permite consultar los resultados financieros desde esta instalación.')
    assert.equal(get(items, id).processedRows, null)
  }
})

test('lectores de recibos usan la guardia nativa de lectura, nunca la de escritores staging', () => {
  assert.equal((source.match(/await assertRentabilidadReadIdentity\(prisma\)/g) ?? []).length, 2)
  assert.doesNotMatch(source, /\bassertRentabilidadConfiguration\b/)
})

test('guardia nativa de lectura denegada no consulta recibos ni impide consultar OneDrive', async () => {
  const h = adapterHarness({ rentabilidadGuardFailure: true })
  const items = await h.run()
  assert.equal(h.reads.length, 0)
  assert.equal(h.driveQueries.length, 1)
  assert.equal(h.guards.filter(guard => guard === 'rentabilidad').length, 2)
  for (const id of ['isp-daily-import', 'monthly-close']) {
    assert.equal(get(items, id).result, 'No se pudo consultar')
    assert.equal(get(items, id).light, 'amber')
    assert.equal(get(items, id).processedRows, null)
  }
  assert.equal(get(items, 'onedrive-invoice-reader').light, 'green')
  assert.doesNotMatch(JSON.stringify(items), /SECRET|DATABASE_URL|postgres:\/\//)
})

test('fallo de importación de Prisma también se contiene; nunca rompe toda la pantalla', async () => {
  const h = adapterHarness({ importFailure: true })
  const items = await h.run()
  assert.equal(items.length, 6)
  assert.equal(h.reads.length, 0)
  assert.equal(get(items, 'isp-daily-import').result, 'No se pudo consultar')
  assert.equal(get(items, 'payroll-sync').result, 'Sin datos')
  assert.doesNotMatch(JSON.stringify(items), /SECRET/)
})

test('fuente OneDrive caída no oculta el último diario ni el cierre mensual', async () => {
  const items = await adapterHarness({ driveFailure: true }).run()
  assert.equal(get(items, 'onedrive-invoice-reader').result, 'No se pudo consultar')
  assert.equal(get(items, 'isp-daily-import').light, 'green')
  assert.equal(get(items, 'monthly-close').light, 'green')
  assert.doesNotMatch(JSON.stringify(items), /SECRET|postgres:\/\//)
})

test('textos principales en español claro: detalles técnicos solo en evidence', async () => {
  const variants = [
    await readProcessStatusesFromSources(sources(), NOW),
    await readProcessStatusesFromSources(sources({ ispDaily: async () => null, oneDrive: async () => null, monthlyClose: async () => null }), NOW),
    await readProcessStatusesFromSources(sources({ ispDaily: async () => { throw new Error('P1001') }, oneDrive: async () => { throw new Error('FINANCE_RUNTIME_NOT_APPROVED') } }), NOW),
    [statusFromExecution('isp-daily-import', ispReceipt({ executedAt: '2026-12-01T01:00:00Z' }), NOW),
      statusFromExecution('monthly-close', ispReceipt({ month: '2026-09' }), NOW),
      statusFromOneDrive(driveReceipt({ status: 'FAILED', lastError: 'LEASE_RECOVERY_EXHAUSTED' }), NOW)],
  ]
  for (const items of variants) for (const item of items) {
    assert.doesNotMatch([item.result, item.detail, item.error].join(' '), /\b(?:cron|worker|UTC|recibos?|lease|source|baseline|runtime|schema|sync)\b|Europe\/Madrid|finance_sync|rentabilidad_ejecuciones/i)
  }
  assert.match(get(variants[0], 'isp-daily-import').evidence, /rentabilidad_ejecuciones/)
  const unavailable = get(variants[2], 'isp-daily-import')
  assert.equal(unavailable.result, 'No se pudo consultar')
  assert.match(unavailable.detail, /Esto no significa que el proceso haya fallado/)
})

test('el módulo no importa ejecutores ni consulta tablas de negocio para fabricar éxitos', () => {
  assert.doesNotMatch(source, /import\(['"][^'"]*(?:assembly|automation|microsoft-graph|nominas-sync|ispgestion|confirming-folder-import)[^'"]*['"]\)/)
  assert.doesNotMatch(source, /\b(?:fetch|syncPayrollMonth|runRentabilidadDaily|enqueueDaily|appendRun|saveSnapshot)\s*\(/)
  assert.doesNotMatch(source, /\.(?:create|update|delete|upsert|createMany|updateMany|deleteMany)\s*\(|\$executeRaw|\$queryRawUnsafe|process\.env\s*\[/)
  assert.doesNotMatch(source, /FROM\s+(?:nominas|facturas|facturas_recibidas|clientes_web|area5_cierres)\b/i)
})

test('proceso bloqueado agota su plazo sin retener los demás estados', async () => {
  const items = await readProcessStatusesFromSources(sources({ ispDaily: () => new Promise(() => {}) }), NOW, 15)
  const stopped = get(items, 'isp-daily-import')
  assert.equal(stopped.result, 'No se pudo consultar')
  assert.equal(stopped.light, 'amber')
  assert.equal(stopped.processedRows, null)
  assert.match(stopped.error ?? '', /tardado demasiado/)
  assert.equal(get(items, 'onedrive-invoice-reader').light, 'green')
  assert.equal(get(items, 'monthly-close').light, 'green')
})
