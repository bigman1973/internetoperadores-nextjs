import type { Prisma } from '@prisma/client'
import { sourceHash } from '../rentabilidad/types'
import { projectPublicDetailReport, validateDetailCacheRow } from '../rentabilidad/detail-cache'
import { GET_GRAPH } from '../rentabilidad/fast-summary'
import { readPaidInvoiceCollectionEvidence } from '../finanzas/paid-invoices-collection-db'
import { buildCierre, cents, cierrePaidDataConsistent, issue, sumCents, type CierreSources, type CierreSnapshot, type CierreProvider, type CierreCollection } from './cierre'
import { isM10ProductionConfigured } from './runtime'

/** All operations in this file are bounded SELECTs on the caller's RR / READ ONLY snapshot. */
type Tx = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>
async function pages(tx: Tx, sql: string, args: unknown[] = []): Promise<any[]> {
  const result: any[] = []
  for (let offset = 0; offset < 100000; offset += 500) {
    const rows = await tx.$queryRawUnsafe<any[]>(`${sql} LIMIT 500 OFFSET ${offset}`, ...args)
    result.push(...rows)
    if (rows.length < 500) return result
  }
  throw Error('M10_SOURCE_LIMIT_EXCEEDED')
}
const COLLECTION_TABLES = ['facturas_emitidas','facturas','clientes_web','empresas_grupo_draxton','remesas','conciliaciones_remesas','movimientos_bancarios','sub_remesas_banco','devoluciones_remesas','asignaciones_devolucion_remesa_b6','vinculos_movimiento_documento','documentos_conciliables','operaciones_justificacion_b4','estado_justificacion_movimientos','facturas_contratos_draxton','contratos_draxton','proyectos_contratos_draxton','rentabilidad_lineas']
const OPTIONAL_TABLES = [...COLLECTION_TABLES, 'rentabilidad_snapshots','rentabilidad_public_detail_reports','rentabilidad_get_revisions','rentabilidad_invoice_requirements','rentabilidad_invoice_periods','rentabilidad_invoice_receipts','facturas_recibidas','nominas','nomina_documentos','puestos_organizativos']
const iso = (v: Date | string) => v instanceof Date ? v.toISOString() : v
export async function readCierreSources(tx: Tx, period: string, environment: 'STAGING' | 'PRODUCTION' = isM10ProductionConfigured() ? 'PRODUCTION' : 'STAGING'): Promise<CierreSources> {
  const capabilities = await tx.$queryRawUnsafe<any[]>('SELECT name,to_regclass(\'public.\' || name) IS NOT NULL AS present FROM unnest($1::text[]) name ORDER BY name LIMIT 40', [...new Set(OPTIONAL_TABLES)])
  const available = new Set(capabilities.filter(c => c.present === true).map(c => c.name))
  const result: CierreSources = { report: null, evidence: [], collections: [], providers: [], payroll: { loaded: null, documented: null, complete: null }, issues: [] }
  const year = Number(period.slice(0, 4)), month = Number(period.slice(5, 7))
  const end = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  if (available.has('rentabilidad_snapshots')) {
    const heads = await tx.$queryRawUnsafe<any[]>(`SELECT id,version,source_hash AS hash,payload,created_at AS observed FROM rentabilidad_snapshots WHERE month=$1 AND kind='PROYECCION' ORDER BY version DESC LIMIT 1`, period)
    if (heads.length) {
      const head = heads[0], payload = head.payload
      const { generatedAt: _date, runs: _runs, snapshots: _snapshots, ...semantic } = payload
      if (payload.period !== period || payload.mode !== 'real' || sourceHash({ month: period, kind: 'PROYECCION', semantic }) !== head.hash) throw Error('M10_NATIVE_SNAPSHOT_INVALID')
      result.report = projectPublicDetailReport(payload)
      result.evidence.push({ source: 'rentabilidad_snapshots:PROYECCION', id: head.id, version: head.version, hash: head.hash, observedAt: iso(head.observed) })
      let cacheUsed = false
      if (available.has('rentabilidad_public_detail_reports') && available.has('rentabilidad_get_revisions')) {
        const caches = await tx.$queryRawUnsafe<any[]>(`SELECT d.payload,d.report_hash AS hash,d.source_pin AS pin,d.prepared_at AS observed FROM rentabilidad_public_detail_reports d JOIN rentabilidad_get_revisions r ON r.revision=d.revision WHERE d.environment=$6 AND d.period=$1 AND d.mode='real' AND d.head_id=$2::uuid AND d.head_version=$3 AND d.head_hash=$4 AND r.graph=$5 ORDER BY d.revision DESC,d.prepared_at DESC LIMIT 1`, period, head.id, head.version, head.hash, GET_GRAPH, environment)
        if (caches.length) {
          const stored = caches[0], row = validateDetailCacheRow(stored.payload)
          if (row.environment !== environment || row.period !== period || row.mode !== 'real' || row.head.id !== head.id || row.head.version !== head.version || row.head.hash !== head.hash || row.reportHash !== stored.hash || row.sourcePin !== stored.pin) throw Error('M10_NATIVE_CACHE_INVALID')
          result.report = row.report
          result.evidence.push({ source: 'rentabilidad_public_detail_reports', id: head.id, version: head.version, hash: row.reportHash, observedAt: iso(stored.observed) })
          cacheUsed = true
          result.issues.push(issue('CACHE_FRESCURA_PROVISIONAL', 'Caché sellada del snapshot identificado; no se presume cierre definitivo ni actualidad de todas sus fuentes.'))
        }
      }
      if (!cacheUsed) result.issues.push(issue('SOLO_SNAPSHOT_NATIVO', 'Se usa la proyección nativa persistida del período. No se ha recalculado ni se garantiza frescura frente a cambios posteriores.'))
      const alertCounts = new Map<string, number>()
      for (const alert of result.report.alerts ?? []) { const code = typeof alert.type === 'string' && /^[A-Z_0-9]{1,100}$/.test(alert.type) ? alert.type : 'INCIDENCIA_NATIVA'; alertCounts.set(code, (alertCounts.get(code) ?? 0) + 1) }
      for (const [code, count] of alertCounts) result.issues.push(issue(code, `${count} incidencia(s) de la fuente nativa; consultar Rentabilidad para el detalle autorizado.`))
    }
  }
  if (available.has('facturas_emitidas')) {
    const identityColumns = available.has('facturas') ? 'f.id_cliente::text AS client_code,f.situacion AS source_state,f.total::text AS source_total' : 'NULL::text AS client_code,NULL::text AS source_state,NULL::text AS source_total'
    const identityJoin = available.has('facturas') ? 'LEFT JOIN facturas f ON f.id=fe.factura_isp_id' : ''
    const sales = await pages(tx, `SELECT fe.id,fe.cliente AS label,fe.total::text AS total,fe.fecha::date::text AS date,fe.estado::text AS state,${identityColumns} FROM facturas_emitidas fe ${identityJoin} WHERE fe.fecha >= $1::date AND fe.fecha < $2::date AND fe.estado::text<>'ANULADA' ORDER BY fe.id`, [`${period}-01`, end])
    let evidence: Awaited<ReturnType<typeof readPaidInvoiceCollectionEvidence>> = []
    if (COLLECTION_TABLES.every(t => available.has(t))) {
      // Native reader verifies actual settlement identity, refunds, remittances and C11 evidence.
      evidence = await readPaidInvoiceCollectionEvidence(tx)
    } else result.issues.push(issue('COBROS_FUENTE_INCOMPLETA', 'No están disponibles todas las fuentes nativas de confirmación de cobro.'))
    const byId = new Map(evidence.map(e => [e.invoiceId, e]))
    result.collections = sales.map((sale): CierreCollection => {
      const proof = byId.get(sale.id)
      const total = cents(sale.total)
      const amountsMatch = total !== null && total === cents(sale.source_total)
      const confirmed = !!proof && !proof.invalidReason && !proof.returned && cierrePaidDataConsistent(sale.total, sale.source_total, sale.date, proof.paymentDateISO) && (proof.ispPaid || proof.remittancePaid || proof.recovered || proof.confirming?.coverage === 'PAID') && !!sale.client_code
      const pending = !!proof && !proof.invalidReason && (proof.returned || String(sale.source_state).toUpperCase() === 'PENDIENTE') && !!sale.client_code && amountsMatch
      return { invoiceId: sale.id, clientCode: sale.client_code ?? null, label: String(sale.label), totalIncludingTax: total, status: confirmed ? 'CONFIRMADO' : pending ? 'PENDIENTE' : 'DESCONOCIDO', paymentDate: confirmed ? proof!.paymentDateISO : null }
    })
    result.evidence.push({ source: 'cobros_nativos:fecha_factura', id: null, version: null, hash: sourceHash(result.collections), observedAt: null })
    if (!sales.length) result.issues.push(issue('COBROS_SIN_DATOS', 'No hay facturas observadas del mes en la fuente local; no se afirma cobro cero.'))
    if (result.collections.some(c => c.status === 'DESCONOCIDO')) result.issues.push(issue('COBRO_NO_ACREDITADO', 'Hay cobros sin fecha, identificación o evidencia suficiente; no se presumen pendientes ni confirmados.'))
  } else result.issues.push(issue('COBROS_FUENTE_AUSENTE', 'Fuente nativa de facturas/cobros no disponible.'))
  const requirements = available.has('rentabilidad_invoice_requirements') ? await pages(tx, `SELECT provider_key AS key,due_months AS months,version FROM (SELECT DISTINCT ON(provider_key) provider_key,due_months,version FROM rentabilidad_invoice_requirements WHERE year=$1 ORDER BY provider_key,version DESC) r ORDER BY provider_key`, [year]) : []
  const purchasesAvailable = ['rentabilidad_invoice_periods','rentabilidad_invoice_receipts','facturas_recibidas'].every(t => available.has(t))
  const purchases = purchasesAvailable ? await pages(tx, `SELECT p.provider_key AS key,p.invoice_id AS id,p.net_cents::text AS cents,p.version,p.human_verified AS verified,p.currency,fr.estado::text AS state,fr.calidad::text AS quality,fr.conflicto_identidad AS conflict,fr.duplicado_externo AS duplicate,fr.copia_de_id AS copy,fr.naturaleza_documento::text AS nature,r.state AS receipt_state FROM rentabilidad_invoice_periods p JOIN rentabilidad_invoice_receipts r ON r.id=p.receipt_id JOIN facturas_recibidas fr ON fr.id=p.invoice_id WHERE p.service_month=$1 AND NOT EXISTS(SELECT 1 FROM rentabilidad_invoice_periods newer WHERE newer.replacement_invoice_id=p.invoice_id LIMIT 1) ORDER BY p.provider_key,p.invoice_id`, [period]) : []
  const keys = [...new Set([...requirements.map(r => r.key), ...purchases.map(p => p.key)])].sort()
  result.providers = keys.map((key): CierreProvider => {
    const due = requirements.find(r => r.key === key), all = purchases.filter(p => p.key === key)
    const valid = all.filter(p => p.verified === true && p.currency === 'EUR' && p.quality === 'VALIDA' && !p.conflict && !p.duplicate && !p.copy && p.nature === 'FACTURA_RECIBIDA' && !['ANULADA','DESCARTADA','RECHAZADA'].includes(p.state) && p.receipt_state === 'COMPLETE')
    const unique = [...new Map(valid.map(p => [p.id, p])).values()]
    return { key, status: unique.length ? 'RECIBIDA' : all.length || !purchasesAvailable || !due ? 'DESCONOCIDO' : due.months.includes(month) ? 'FALTANTE' : 'NO_EXIGIBLE', documents: purchasesAvailable ? unique.length : null, netBase: sumCents(unique.map(p => /^-?\d+$/.test(p.cents) ? p.cents : null)) }
  })
  if (!requirements.length || !keys.length) result.issues.push(issue('PROVEEDORES_COBERTURA_DESCONOCIDA', 'Sin catálogo de exigibilidad completo para el período. Las facturas por fecha de emisión no acreditan el mes de servicio.'))
  result.evidence.push({ source: 'proveedores:periodos_servicio_verificados', id: null, version: null, hash: sourceHash({ requirements, purchases }), observedAt: null })
  if (available.has('nominas') && available.has('puestos_organizativos')) {
    const documented = available.has('nomina_documentos') ? `EXISTS(SELECT 1 FROM nomina_documentos d WHERE d.nomina_id=n.id LIMIT 1)` : 'false'
    // Employer is a dated organizational assignment, NOT an invented column on employees.
    // EXISTS avoids multiplication by multiple posts. Cross-company overlap is excluded.
    const counts = await tx.$queryRawUnsafe<any[]>(`SELECT count(*) FILTER(WHERE io AND NOT other)::int AS loaded,count(*) FILTER(WHERE io AND NOT other AND documented)::int AS documented,count(*) FILTER(WHERE NOT io OR other)::int AS unscoped FROM (SELECT (${documented} OR NULLIF(n.archivo_url,'') IS NOT NULL) AS documented,EXISTS(SELECT 1 FROM puestos_organizativos p WHERE p.empleado_id=n.empleado_id AND upper(btrim(p.empresa_grupo))='INTERNET OPERADORES' AND p.fecha_inicio < $4::date AND (p.fecha_fin IS NULL OR p.fecha_fin >= $3::date) LIMIT 1) AS io,EXISTS(SELECT 1 FROM puestos_organizativos p WHERE p.empleado_id=n.empleado_id AND (p.empresa_grupo IS NULL OR upper(btrim(p.empresa_grupo))<>'INTERNET OPERADORES') AND p.fecha_inicio < $4::date AND (p.fecha_fin IS NULL OR p.fecha_fin >= $3::date) LIMIT 1) AS other FROM nominas n WHERE n.anio=$1 AND n.mes=$2) scoped LIMIT 1`, year, month, `${period}-01`, end)
    const noProvenEmployer = counts[0]?.loaded === 0 && counts[0]?.unscoped > 0
    result.payroll = { loaded: noProvenEmployer ? null : counts[0]?.loaded ?? null, documented: noProvenEmployer ? null : counts[0]?.documented ?? null, complete: null }
    if (counts[0]?.unscoped > 0) result.issues.push(issue('NOMINAS_EMPRESA_NO_ACREDITADA_O_AJENA', 'Hay nóminas sin atribución inequívoca a IO en los puestos fechados del mes o de otra sociedad; no se incluyen en el conteo IO.'))
    result.evidence.push({ source: 'nominas:IO_solo_conteos_agregados', id: null, version: null, hash: sourceHash(result.payroll), observedAt: null })
  }
  return result
}
export async function prepareCierreSnapshot(tx: Tx, period: string, now: Date): Promise<CierreSnapshot> { return buildCierre(period, await readCierreSources(tx, period), now) }
