import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from 'dotenv'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { TreasuryFlow } from '../lib/tesoreria/types'

/**
 * INTEGRACIÓN LOCAL, EXCLUSIVAMENTE SINTÉTICA. No usa mocks, ISP, permisos ni datos de negocio.
 * Requiere PostgreSQL 16, prisma db push y el helper B4 original previamente instalados.
 * Ejecutar: TESORERIA_LOCAL_DB_TEST=1 pnpm exec tsx --test tests/tesoreria-db.local.test.ts
 * Sin opt-in no carga .env, no importa el singleton Prisma y no abre conexiones.
 * No crea extensiones, tablas, funciones, roles, permisos ni servicios.
 */
const optedIn = process.env.TESORERIA_LOCAL_DB_TEST === '1'
const databaseName = 'io_staging_finanzas'
const localPassword = 'local_m4_only'

function assertLocalEnvironment(env: Record<string, string | undefined>): string {
  assert.equal(env.TESORERIA_LOCAL_DB_TEST, '1', 'Se requiere opt-in local explícito')
  assert.equal(env.FINANCE_STAGING_SANDBOX, '1', 'Se requiere sandbox financiero')
  let url: URL
  try { url = new URL(env.DATABASE_URL || '') } catch { throw new Error('DATABASE_URL local inválida') }
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol), 'Sólo PostgreSQL local')
  assert.equal(url.hostname, '127.0.0.1', 'Prohibida toda BD externa, DNS o socket alternativo')
  assert.equal(url.port || '5432', '5432', 'Sólo el puerto local aprobado')
  assert.equal(url.pathname, `/${databaseName}`, 'Sólo la base local aprobada')
  assert.equal(url.username, databaseName, 'Sólo el usuario local aprobado')
  assert.ok(decodeURIComponent(url.password) === localPassword, 'Sólo la credencial sintética local')
  assert.equal(url.hash, '', 'No se admiten fragmentos')
  // Parámetros como host, options o schema podrían cambiar el destino/contexto efectivo.
  assert.ok([...url.searchParams].every(([key, value]) => key === 'schema' && value === 'public'), 'Parámetros de conexión no aprobados')
  assert.ok(url.searchParams.getAll('schema').length <= 1, 'Sin parámetros duplicados')
  assert.ok(!env.DIRECT_URL && !env.SHADOW_DATABASE_URL, 'No se admiten conexiones alternativas')
  assert.notEqual(env.VERCEL_ENV, 'production', 'Nunca ejecutar en producción')
  assert.notEqual(env.NODE_ENV, 'production', 'Nunca ejecutar en producción')
  assert.notEqual(env.FINANCE_MODEL_PRODUCTION_ENABLED, '1', 'Producción debe estar deshabilitada')
  return url.toString()
}

test('guardas locales rechazan conexiones no aprobadas antes de importar Prisma', () => {
  const safe = {
    TESORERIA_LOCAL_DB_TEST: '1', FINANCE_STAGING_SANDBOX: '1',
    DATABASE_URL: `postgresql://${databaseName}:${localPassword}@127.0.0.1:5432/${databaseName}?schema=public`,
  }
  assert.ok(assertLocalEnvironment(safe))
  const unsafe = [
    { TESORERIA_LOCAL_DB_TEST: '0' }, { FINANCE_STAGING_SANDBOX: '0' },
    { DATABASE_URL: safe.DATABASE_URL.replace('127.0.0.1', 'localhost') },
    { DATABASE_URL: safe.DATABASE_URL.replace('127.0.0.1', 'db.example.invalid') },
    { DATABASE_URL: safe.DATABASE_URL.replace(':5432', ':5433') },
    { DATABASE_URL: safe.DATABASE_URL.replace(`/${databaseName}?`, '/otra_base?') },
    { DATABASE_URL: safe.DATABASE_URL.replace(`${databaseName}:`, 'postgres:') },
    { DATABASE_URL: `${safe.DATABASE_URL}&host=db.example.invalid` },
    { DATABASE_URL: `${safe.DATABASE_URL}&options=-csearch_path=otro` },
    { DATABASE_URL: safe.DATABASE_URL.replace('schema=public', 'schema=otro') },
    { DIRECT_URL: safe.DATABASE_URL }, { SHADOW_DATABASE_URL: safe.DATABASE_URL },
    { VERCEL_ENV: 'production' }, { NODE_ENV: 'production' }, { FINANCE_MODEL_PRODUCTION_ENABLED: '1' },
  ]
  for (const override of unsafe) assert.throws(() => assertLocalEnvironment({ ...safe, ...override }))
})

type Fingerprint = { tabla: string; filas: string; sumaHash: string }
type ReadOnlyProof = { readOnly: string; isolation: string; db: string; usuario: string }

async function tableNames(db: PrismaClient): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ tabla: string }>>`
    SELECT tablename AS tabla FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename
  `
  assert.ok(rows.length > 0, 'El esquema local debe estar aplicado previamente')
  for (const { tabla } of rows) assert.match(tabla, /^[A-Za-z_][A-Za-z0-9_]*$/, 'Identificador de tabla inesperado')
  return rows.map(row => row.tabla)
}

async function fingerprints(db: PrismaClient, tables: string[]): Promise<Fingerprint[]> {
  assertLocalEnvironment(process.env)
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    const result: Fingerprint[] = []
    for (const tabla of tables) {
      // Nombres del catálogo local previamente validados, no entrada de usuario.
      // Hash multiconjunto de TODAS las columnas: detecta cambios aunque el conteo no cambie.
      // Nunca se imprime ni se devuelve una fila de negocio; la base debe estar vacía al inicio.
      const [row] = await tx.$queryRawUnsafe<Array<{ filas: string; sumaHash: string }>>(
        `SELECT count(*)::text AS filas, COALESCE(sum(hashtextextended(row_to_json(t)::text, 0)::numeric), 0)::text AS "sumaHash" FROM public."${tabla}" t`,
      )
      result.push({ tabla, ...row })
    }
    return result
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000 })
}

function sqlTemplate(args: unknown): string {
  if (!Array.isArray(args)) return ''
  if (typeof args[0] === 'string') return args[0]
  if (Array.isArray(args[0])) return args[0].join('?')
  return args[0]?.strings?.join('?') ?? ''
}

const at = (day: string) => new Date(`${day}T12:00:00Z`)

test('PostgreSQL local: snapshot SQL real READ ONLY, previsión conservadora y ninguna escritura', {
  skip: optedIn ? false : 'Opt-in: TESORERIA_LOCAL_DB_TEST=1; no se abre ninguna BD',
  timeout: 120_000,
}, async t => {
  // Sólo .env del repositorio, sin override del entorno explícito y sin fallback externo.
  const envPath = fileURLToPath(new URL('../.env', import.meta.url))
  const local = parse(readFileSync(envPath))
  for (const key of ['DATABASE_URL', 'FINANCE_STAGING_SANDBOX']) {
    if (process.env[key] === undefined && local[key] !== undefined) process.env[key] = local[key]
  }
  assertLocalEnvironment(process.env)
  assert.ok(!(globalThis as { prisma?: unknown }).prisma, 'Proceso dedicado: no reutilizar un cliente de destino desconocido')
  // Import dinámico después de las guardas: se ejecutan el lector y todos los guards originales.
  const { default: db, currentImpersonationTransactionClient } = await import('../lib/prisma')
  const { readTreasurySnapshot } = await import('../lib/tesoreria/db')
  const prefix = `m4test-${randomUUID()}`
  const id = (name: string) => `${prefix}-${name}`
  const taxIds: number[] = []
  const installmentIds: number[] = []
  const wrapperIds: string[] = []
  const operationIds: string[] = []
  const linkIds: string[] = []
  let actorId: number | undefined
  let baseline: Fingerprint[] | undefined
  let tables: string[] = []
  let seeded = false
  let observing = false
  const readOnlyProofs: ReadOnlyProof[] = []
  const sqlDuringReads: string[] = []

  // Observador transparente: next() ejecuta siempre el SQL original, sin sustituir respuestas.
  // Tras SET READ ONLY consulta los settings REALES en el MISMO cliente de transacción.
  db.$use(async (params, next) => {
    const statement = sqlTemplate(params.args)
    if (observing && ['queryRaw', 'executeRaw', 'queryRawUnsafe', 'executeRawUnsafe'].includes(params.action)) {
      sqlDuringReads.push(statement)
    }
    const result = await next(params)
    if (observing && /^\s*SET TRANSACTION READ ONLY\s*$/i.test(statement)) {
      assert.equal(params.runInTransaction, true)
      const tx = currentImpersonationTransactionClient()
      assert.ok(tx, 'El SET debe pertenecer a la transacción real del snapshot')
      const [proof] = await tx.$queryRaw<ReadOnlyProof[]>`
        SELECT current_setting('transaction_read_only') AS "readOnly",
          current_setting('transaction_isolation') AS isolation,
          current_database() AS db, current_user AS usuario
      `
      readOnlyProofs.push(proof)
    }
    return result
  })

  try {
    const [identity] = await db.$queryRaw<Array<{ db: string; usuario: string; address: string; version: number }>>`
      SELECT current_database() AS db, current_user AS usuario, host(inet_server_addr()) AS address,
        current_setting('server_version_num')::int AS version
    `
    assert.equal(identity.db, databaseName)
    assert.equal(identity.usuario, databaseName)
    assert.equal(identity.address, '127.0.0.1')
    assert.ok(identity.version >= 160000 && identity.version < 170000, 'Se requiere PostgreSQL 16 local')
    const [helper] = await db.$queryRaw<Array<{ centimos: number }>>`SELECT b4_importe_bancario_centimos(12.34::double precision) AS centimos`
    assert.equal(helper.centimos, 1234, 'Usar el helper B4 original, no una función de test')
    tables = await tableNames(db)
    baseline = await fingerprints(db, tables)
    assert.ok(baseline.every(row => row.tabla === '_prisma_migrations' || row.filas === '0'), 'Sólo una base local VACÍA: no leer ni tocar datos de negocio')
    seeded = true
    assertLocalEnvironment(process.env)

    await db.cuentaBancaria.createMany({ data: [
      { id: id('account'), banco: 'Banco SINTÉTICO m4test', alias: id('extracto'), iban: id('iban-0001'), saldoActual: 999999.99, fechaSaldo: at('2026-12-24'), fechaCorteExtracto: at('2026-12-24') },
      { id: id('no-statement'), banco: 'Banco SINTÉTICO m4test', alias: id('sin-extracto'), iban: id('iban-0002'), saldoActual: 888888.88, fechaSaldo: at('2026-12-24') },
    ] })
    async function movement(name: string, amount: number, extra: Partial<Prisma.MovimientoBancarioUncheckedCreateInput> = {}) {
      return db.movimientoBancario.create({ data: {
        id: id(name), cuentaId: id('account'), fechaOperacion: at('2026-12-18'), fechaValor: at('2026-12-18'),
        concepto: `${id(name)} SINTÉTICO; sin negocio`, importe: amount, hashUnico: id(`hash-${name}`), ...extra,
      } })
    }
    await movement('old-balance', 1, { fechaOperacion: at('2026-12-20'), saldo: 900 })
    await movement('last-balance', 10.55, { fechaOperacion: at('2026-12-23'), saldo: 1234.56 })
    await movement('new-without-balance', 9, { fechaOperacion: at('2026-12-24'), saldo: null })
    await movement('duplicate-balance', 8, { fechaOperacion: at('2026-12-24'), saldo: 9876.54, duplicadoDeId: id('last-balance') })

    const uniqueNif = id('nif-unico')
    const ambiguousNif = id('nif-ambiguo')
    await db.entidadFiscal.createMany({ data: [
      { id: id('fiscal-unique'), tipo: 'PROVEEDOR', razonSocial: id('SINTETICO-unico'), nifCif: uniqueNif, plazoVencimiento: 30 },
      { id: id('fiscal-ambiguous-1'), tipo: 'PROVEEDOR', razonSocial: id('SINTETICO-ambiguo-1'), nifCif: ambiguousNif, plazoVencimiento: 10 },
      { id: id('fiscal-ambiguous-2'), tipo: 'PROVEEDOR', razonSocial: id('SINTETICO-ambiguo-2'), nifCif: ambiguousNif.toUpperCase(), plazoVencimiento: 60 },
    ] })
    async function supplier(name: string, total: number, extra: Partial<Prisma.FacturaRecibidaUncheckedCreateInput> = {}) {
      return db.facturaRecibida.create({ data: {
        id: id(name), proveedor: `${id(name)} SINTÉTICO`, numFactura: id(name), fecha: at('2026-12-01'),
        base: total, tipoIva: 0, importeIva: 0, total, estado: 'VALIDADA', calidad: 'VALIDA', ...extra,
      } })
    }
    await supplier('explicit-date', 121.01, { cif: uniqueNif, fechaVencimiento: at('2026-12-28') })
    await supplier('unique-term', 202.02, { cif: ` ${uniqueNif.toUpperCase()} ` })
    await supplier('no-date', 303.03)
    await supplier('ambiguous-term', 404.04, { cif: ambiguousNif })
    for (const name of ['wrapper-only', 'partial', 'stale-reverted', 'misaligned']) await supplier(name, 100)
    await supplier('not-validated', 9999, { estado: 'PENDIENTE_REVISION', fechaVencimiento: at('2026-12-28') })

    await db.empleado.create({ data: { id: id('employee'), nombreCompleto: id('PERSONA-SINTETICA'), nif: id('NIF-NO-REAL') } })
    await db.nomina.create({ data: { id: id('payroll'), empleadoId: id('employee'), mes: 12, anio: 2026,
      devengadoTotal: 2000, netoPercibir: 1234.56, irpf: 500, ssTrabajador: 265.44, ssEmpresa: 650,
      costeTotalEmpresa: 2650, liquidacionDevengado: 300, liquidacionNeto: 200, liquidacionCoste: 400,
    } })
    async function tax(name: string, amount: string, extra: Partial<Prisma.DocumentoAAPPUncheckedCreateInput> = {}) {
      const row = await db.documentoAAPP.create({ data: { titulo: `${id(name)} SINTÉTICO`, organismo: 'hacienda', categoria: 'iva',
        fechaDocumento: at('2026-12-01'), fechaLimite: at('2026-12-30'), importe: amount, estado: 'pendiente', notas: prefix, ...extra,
      } })
      taxIds.push(row.id)
      return row
    }
    const singleTax = await tax('single-tax', '80.01')
    const parentTax = await tax('installment-parent', '600.06')
    const paidTax = await tax('paid-tax', '999.99', { estado: 'pagado' })
    for (const [index, amount, day, estado] of [
      [1, '100.01', '2026-12-31', 'pendiente'], [2, '200.02', '2026-12-20', 'vencido'], [3, '300.03', '2026-12-18', 'pagado'],
    ] as const) {
      const row = await db.pagoFraccionado.create({ data: { documentoId: parentTax.id, numeroCuota: index, totalCuotas: 3,
        importe: amount, fechaVencimiento: at(day), estado, referencia: id(`cuota-${index}`), notas: prefix,
      } })
      installmentIds.push(row.id)
    }

    // Actor exclusivamente sintético, inactivo y VISOR, sin permisos/roles asignados ni login utilizable.
    const actor = await db.usuarioAdmin.create({ data: { email: `${prefix}@example.invalid`, nombre: id('ACTOR-SINTETICO-INACTIVO'),
      passwordHash: 'm4test-disabled-not-a-password-hash', rol: 'VISOR', roles: [], activo: false,
    } })
    actorId = actor.id
    async function wrapper(data: Omit<Prisma.DocumentoConciliableUncheckedCreateInput, 'id'>) {
      const row = await db.documentoConciliable.create({ data })
      wrapperIds.push(row.id)
      return row.id
    }
    const only = await wrapper({ tipo: 'FACTURA_RECIBIDA', facturaRecibidaId: id('wrapper-only'), importeObjetivoCentimos: -10000 })
    const partial = await wrapper({ tipo: 'FACTURA_RECIBIDA', facturaRecibidaId: id('partial'), importeObjetivoCentimos: -10000 })
    const stale = await wrapper({ tipo: 'FACTURA_RECIBIDA', facturaRecibidaId: id('stale-reverted'), importeObjetivoCentimos: -10000 })
    await wrapper({ tipo: 'FACTURA_RECIBIDA', facturaRecibidaId: id('misaligned'), importeObjetivoCentimos: -9000 })
    await wrapper({ tipo: 'NOMINA', nominaId: id('payroll'), importeObjetivoCentimos: -123456 })
    const taxWrapper = await wrapper({ tipo: 'IMPUESTO_TGSS', documentoAappId: singleTax.id, importeObjetivoCentimos: -8001 })
    const installmentWrapper = await wrapper({ tipo: 'IMPUESTO_TGSS', pagoFraccionadoId: installmentIds[0], importeObjetivoCentimos: -10001 })
    assert.ok(only)
    async function payment(name: string, documentId: string, cents: number, reverted = false, active = true) {
      const bank = await movement(name, cents / 100)
      const operation = await db.operacionJustificacionB4.create({ data: { movimientoId: bank.id,
        estado: reverted ? 'REVERTIDA' : 'APLICADA', revertidaAt: reverted ? at('2026-12-19') : null,
        aplicadaAt: at('2026-12-18'), idempotencyKey: id(name), payloadHash: id(`payload-${name}`),
        versionEsperada: 1, solicitadaPorId: actor.id, snapshotSolicitud: { sintetico: prefix },
      } })
      operationIds.push(operation.id)
      await db.estadoJustificacionMovimientoB4.create({ data: { movimientoId: bank.id, estado: 'JUSTIFICADO' } })
      const link = await db.vinculoMovimientoDocumento.create({ data: { movimientoId: bank.id, documentoConciliableId: documentId,
        tipoLinea: 'DOCUMENTO', importeCentimos: cents, activo: active, operacionCreacionId: operation.id,
      } })
      linkIds.push(link.id)
    }
    await payment('partial-active', partial, -2500)
    await payment('partial-reverted-inactive', partial, -1500, true, false)
    // Evidencia sintética inconsistente retenida: una operación revertida nunca acredita pago.
    await payment('stale-active-reverted', stale, -2000, true)
    await payment('tax-partial', taxWrapper, -1000)
    await payment('installment-partial', installmentWrapper, -5001)

    const before = await fingerprints(db, tables)
    const read = async () => {
      assertLocalEnvironment(process.env)
      observing = true
      try { return await readTreasurySnapshot(new Date('2026-12-24T12:00Z')) } finally { observing = false }
    }
    const first = await read()
    const afterFirst = await fingerprints(db, tables)
    const second = await read()
    const afterSecond = await fingerprints(db, tables)
    assert.deepEqual(afterFirst, before, 'Primera lectura: conteos y suma de hashes intactos en todas las tablas')
    assert.deepEqual(afterSecond, before, 'Segunda lectura: conteos y suma de hashes intactos en todas las tablas')
    assert.deepEqual(second, first, 'Misma fecha y mismos datos: snapshots idénticos')
    assert.deepEqual(readOnlyProofs, [0, 1].map(() => ({ readOnly: 'on', isolation: 'repeatable read', db: databaseName, usuario: databaseName })))
    assert.equal(sqlDuringReads.filter(sql => /^\s*SET TRANSACTION READ ONLY\s*$/i.test(sql)).length, 2)
    assert.ok(sqlDuringReads.some(sql => /b4_importe_bancario_centimos/.test(sql) && /vinculos_movimiento_documento/.test(sql)), 'Se ejecuta el SQL B4 original')
    assert.ok(sqlDuringReads.some(sql => /FROM movimientos_bancarios/.test(sql) && /MAX\(x.fecha_operacion/.test(sql)), 'Se ejecuta la consulta real de saldos')
    assert.ok(sqlDuringReads.every(sql => !/\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(sql)), 'El SQL observado no contiene DML/DDL')

    assert.equal(first.generadoEn, '2026-12-24T12:00:00.000Z')
    assert.equal(first.desde, '2026-12-24')
    assert.equal(first.cuentas.length, 2)
    assert.equal(first.saldoConocidoCentimos, 123456)
    assert.equal(first.cuentasSinSaldo, 1)
    const account = first.cuentas.find(row => row.id === id('account'))!
    assert.equal(account.saldoCentimos, 123456, 'El saldoActual editable no es autoridad')
    assert.equal(account.fechaSaldo, '2026-12-23', 'Último saldo de extracto, no apunte posterior sin saldo ni duplicado')
    assert.equal(account.fechaExtracto, '2026-12-24')
    assert.equal(account.origen, 'Saldo del extracto cargado')
    assert.equal(first.cuentas.find(row => row.id === id('no-statement'))?.saldoCentimos, null)
    assert.equal(first.cuentas.find(row => row.id === id('no-statement'))?.origen, null)

    const scheduled = first.semanas.flatMap(week => week.detalle)
    const all = [...scheduled, ...first.sinProgramar]
    function expectFlow(flowId: string, amount: number | null, date: string | null, category: TreasuryFlow['categoria']) {
      const matches = all.filter(row => row.id === flowId)
      assert.equal(matches.length, 1, `Obligación única: ${flowId}`)
      assert.equal(matches[0].importeCentimos, amount, flowId)
      assert.equal(matches[0].fecha, date, flowId)
      assert.equal(matches[0].categoria, category, flowId)
      assert.equal(matches[0].sentido, 'salida', flowId)
    }
    expectFlow(`proveedor:${id('explicit-date')}`, 12101, '2026-12-28', 'proveedores')
    expectFlow(`proveedor:${id('unique-term')}`, 20202, '2026-12-31', 'proveedores')
    expectFlow(`proveedor:${id('no-date')}`, 30303, null, 'proveedores')
    expectFlow(`proveedor:${id('ambiguous-term')}`, 40404, null, 'proveedores')
    expectFlow(`proveedor:${id('wrapper-only')}`, 10000, null, 'proveedores')
    expectFlow(`proveedor:${id('partial')}`, 7500, null, 'proveedores')
    expectFlow(`proveedor:${id('stale-reverted')}`, null, null, 'proveedores')
    expectFlow(`proveedor:${id('misaligned')}`, null, null, 'proveedores')
    expectFlow(`nomina:${id('payroll')}`, 123456, null, 'nominas')
    assert.ok(!scheduled.some(row => row.categoria === 'nominas'), 'Mes/devengos/coste/liquidación no fijan importe adicional ni día de pago')
    expectFlow(`impuesto:${singleTax.id}`, 7001, '2026-12-30', 'impuestos')
    expectFlow(`cuota:${installmentIds[0]}`, 5000, '2026-12-31', 'impuestos')
    expectFlow(`cuota:${installmentIds[1]}`, 20002, '2026-12-20', 'impuestos')
    assert.ok(!all.some(row => [`impuesto:${parentTax.id}`, `impuesto:${paidTax.id}`, `cuota:${installmentIds[2]}`, `proveedor:${id('not-validated')}`].includes(row.id)), 'No duplicar padre/cuotas ni incluir obligaciones pagadas/no validadas')
    assert.equal(all.length, 12)
    assert.equal(scheduled.length, 4)
    assert.equal(scheduled.filter(row => row.categoria === 'impuestos').reduce((sum, row) => sum + row.importeCentimos!, 0), 12001)
    assert.equal(first.cobertura.find(row => row.categoria === 'nominas')?.importeSinFechaCentimos, 123456)
    assert.deepEqual(first.clientes, [])
    assert.deepEqual(first.devoluciones, [])
    t.diagnostic(`SQL real: 2 snapshots READ ONLY / REPEATABLE READ; ${tables.length} tablas con conteo+sumaHash sin cambios; 12 obligaciones sintéticas, 4 programadas. Sin población ISP/canónica de clientes.`)
  } finally {
    observing = false
    try {
      if (seeded) {
        assertLocalEnvironment(process.env)
        // Sólo IDs de esta ejecución, en orden de FKs. Nunca TRUNCATE ni borrado global/prefix ajeno.
        await db.$transaction(async tx => {
          await tx.vinculoMovimientoDocumento.deleteMany({ where: { id: { in: linkIds } } })
          await tx.estadoJustificacionMovimientoB4.deleteMany({ where: { movimientoId: { startsWith: `${prefix}-` } } })
          await tx.operacionJustificacionB4.deleteMany({ where: { id: { in: operationIds } } })
          await tx.documentoConciliable.deleteMany({ where: { id: { in: wrapperIds } } })
          await tx.movimientoBancario.deleteMany({ where: { id: { startsWith: `${prefix}-` } } })
          await tx.pagoFraccionado.deleteMany({ where: { id: { in: installmentIds } } })
          await tx.documentoAAPP.deleteMany({ where: { id: { in: taxIds } } })
          await tx.nomina.deleteMany({ where: { id: id('payroll') } })
          await tx.empleado.deleteMany({ where: { id: id('employee') } })
          await tx.facturaRecibida.deleteMany({ where: { id: { startsWith: `${prefix}-` } } })
          await tx.entidadFiscal.deleteMany({ where: { id: { startsWith: `${prefix}-` } } })
          await tx.cuentaBancaria.deleteMany({ where: { id: { startsWith: `${prefix}-` } } })
          if (actorId !== undefined) await tx.usuarioAdmin.deleteMany({ where: { id: actorId, email: `${prefix}@example.invalid`, activo: false } })
        }, { timeout: 30_000 })
        assert.deepEqual(await fingerprints(db, tables), baseline, 'finally restaura todas las filas al estado inicial; no se reinician secuencias')
        t.diagnostic('Limpieza finally verificada: todas las tablas restauradas; no se alteraron permisos, roles PostgreSQL ni fuentes compartidas.')
      }
    } finally { await db.$disconnect() }
  }
})
