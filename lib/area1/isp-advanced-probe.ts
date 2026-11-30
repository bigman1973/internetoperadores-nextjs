import 'server-only'
import { timingSafeEqual } from 'node:crypto'

/** 30/11/2026: prueba manual de lectura, NO sincronización. Usa el Bearer del
 * cron existente; jamás crea una sesión, llama a escritores ni devuelve PII. */
export const ISP_ADVANCED_DIAGNOSTIC = 'isp-avanzada'
const HOST = 'https://isp.internetpanel.net'
type Env = Record<string, string | undefined>
export const SAMPLE_OPERATIONS = ['clientes', 'contratos_todos', 'facturas_avanzadas', 'facturacion', 'efectos'] as const
export type SampleOperation = typeof SAMPLE_OPERATIONS[number]
export type ProbeRead = (operation: SampleOperation, params: Record<string, string | number>) => Promise<{ records: readonly Readonly<Record<string, unknown>>[]; receivedRecords?: number }>

export function probeRequestGate(request: Request, env: Env = process.env): { status: number; code: string } | null {
  let isolated = false
  try { const u = new URL(env.DATABASE_URL || ''); isolated = ['postgres:', 'postgresql:'].includes(u.protocol) && u.pathname === '/io_staging_finanzas' && decodeURIComponent(u.username) === 'io_staging_finanzas' } catch {}
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.FINANCE_STAGING_SANDBOX !== '1'
    || env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED !== '1' || !isolated) return { status: 404, code: 'STAGING_REQUIRED' }
  const u = new URL(request.url)
  if (request.method !== 'GET' || u.pathname !== '/api/cron/rentabilidad-daily' || u.searchParams.get('diagnostico') !== ISP_ADVANCED_DIAGNOSTIC) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  if ([...u.searchParams.keys()].some(k => !['diagnostico', 'modo', 'operacion', 'pagina'].includes(k)) || [...u.searchParams.keys()].some(k => u.searchParams.getAll(k).length !== 1)) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  const mode = u.searchParams.get('modo') || 'puente'
  if (!['puente', 'familias', 'lectura'].includes(mode) || (mode === 'lectura' && !(SAMPLE_OPERATIONS as readonly string[]).includes(u.searchParams.get('operacion') || ''))
    || !['0', '1', '2'].includes(u.searchParams.get('pagina') || '1')) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  const secret = env.RENTABILIDAD_STAGING_CRON_SECRET, actual = request.headers.get('authorization') || ''
  if (!secret || Buffer.byteLength(actual) !== Buffer.byteLength(`Bearer ${secret}`) || !timingSafeEqual(Buffer.from(actual), Buffer.from(`Bearer ${secret}`))) return { status: 401, code: 'UNAUTHORIZED' }
  // Un Bearer de servicio no autoriza requests de una sesión en actuación.
  if (request.headers.get('cookie') || request.headers.get('x-io-acting-session') || request.headers.get('x-io-impersonation-context')) return { status: 403, code: 'SERVICE_ONLY' }
  return null
}

const SAFE_FIELDS = new Set([
  'id', 'clienteid', 'id_cliente', 'cliente', 'codigo', 'codigo_cliente', 'cod_cliente', 'id_contrato', 'contrato', 'numero_contrato',
  'id_tarifa', 'tarifa', 'estado', 'situacion', 'Situacion', 'tipo', 'tipo_documento', 'Factura', 'Numero_operacion',
  'fecha', 'fecha_inicio', 'fecha_fin', 'fecha_alta', 'fecha_baja', 'Fecha_facturacion', 'vencimiento', 'fecha_vencimiento',
  'base_imponible', 'iva', 'total', 'importe', 'cuota', 'precio', 'precio_periodo', 'importe_pendiente', 'periodicidad', 'descripcion_tarifa',
])
const normalizedSafeFields = new Set([...SAFE_FIELDS].map(key => key.toLowerCase().replace(/_/g, '')))
export function projectProbeRecords(records: readonly Readonly<Record<string, unknown>>[]) {
  return records.slice(0, 3).map(row => Object.fromEntries(Object.entries(row).filter(([key, value]) => normalizedSafeFields.has(key.toLowerCase().replace(/_/g, '')) && (value === null || ['string', 'number', 'boolean'].includes(typeof value)))
    .map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, 100) : value])))
}

export async function runIspAdvancedProbe(request: Request, read: ProbeRead, env: Env = process.env, fetcher: typeof fetch = fetch) {
  const gate = probeRequestGate(request, env)
  if (gate) return { status: gate.status, body: { codigo: gate.code } }
  const u = new URL(request.url)
  if ((u.searchParams.get('modo') || 'puente') === 'lectura') {
    const operation = u.searchParams.get('operacion') as SampleOperation
    const params: Record<string, string | number> = { mostrar: 3, pagina: Number(u.searchParams.get('pagina') || '1') }
    if (operation === 'efectos') { params.order = 'ASC'; params.tipo = 'Ventas' }
    else if (operation !== 'facturacion') params.orden = 'ASC'
    // Cuotas: se mantiene fecha_din literal; primera muestra del mes en curso sin filtros de fecha.
    const result = await read(operation, params)
    return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'lectura', operacion: operation, pagina: params.pagina,
      recibidos: result.receivedRecords ?? result.records.length, proyectados: result.records.length, campos: [...new Set(result.records.flatMap(row => Object.keys(row)))].slice(0, 150),
      muestra: projectProbeRecords(result.records), escriturasISP: 0, importaciones: 0, recalculos: 0 } }
  }
  const id = env.ISPGESTION_CF_ACCESS_CLIENT_ID, secret = env.ISPGESTION_CF_ACCESS_CLIENT_SECRET
  if (!id || !secret) return { status: 503, body: { codigo: 'ACCESS_CREDENTIALS_MISSING' } }
  const accessHeaders = { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }
  const families = [
    ['clientes', '/api/clientes?mostrar=1&pagina=1'], ['contratos_todos', '/api/contratos_todos?mostrar=1&pagina=1'],
    ['servicios_contrato', '/api/servicios_contrato?contrato=1'], ['facturas_avanzadas', '/api/facturas_avanzadas/?mostrar=1&pagina=1'],
    ['efectos', '/api/efectos?mostrar=1&pagina=1'], ['situacion_efectos', '/api/situacion_efectos?id=1'],
    ['facturacion', '/api/facturacion?mostrar=1&pagina=1'], ['facturas_cliente', '/api/facturas/p/000014?mostrar=1&pagina=1'],
    ['contratos_cliente', '/api/contratos/p/000014'], ['formas_pago', '/api/formas_pago'],
    ['grupo_facturacion_cliente', '/api/grupo_facturacion/p/000014'], ['tarifas', '/api/tarifas'],
  ]
  // Sin Basic: acredita el paso por nginx, NO datos/identidades ni éxito funcional
  // de cada función ISP. Se cancela el cuerpo sin interpretarlo ni almacenarlo.
  const familyMode = u.searchParams.get('modo') === 'familias'
  const tests = familyMode ? families.map(([name, path]) => ({ name, path, method: 'GET', access: true, expected: [200, 401] })) : [
    { name: 'healthz_sin_token', path: '/healthz', method: 'GET', access: false, expected: [302, 401, 403] },
    { name: 'healthz_con_token', path: '/healthz', method: 'GET', access: true, expected: [200] },
    // Negativas inofensivas: jamás llamar a funciones GET mutadoras de ISP.
    { name: 'fuera_whitelist', path: '/api/io_prueba_no_permitida', method: 'GET', access: true, expected: [403] },
    { name: 'sufijo_no_permitido', path: '/api/clientes/extra_no_permitido', method: 'GET', access: true, expected: [403] },
    { name: 'healthz_post_bloqueado', path: '/healthz', method: 'POST', access: true, expected: [405] },
    { name: 'healthz_put_bloqueado', path: '/healthz', method: 'PUT', access: true, expected: [405] },
    { name: 'healthz_delete_bloqueado', path: '/healthz', method: 'DELETE', access: true, expected: [405] },
  ]
  const results = []
  for (const test of tests) {
    try {
      const response = await fetcher(`${HOST}${test.path}`, { method: test.method, headers: test.access ? accessHeaders : {}, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12000) })
      let bridge = false
      if (test.name === 'healthz_con_token' && response.status === 200) {
        const reader = response.body?.getReader(); let text = ''; let bytes = 0
        if (reader) { for (;;) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 4096) { void reader.cancel(); throw new Error('BOUNDED_HEALTH') } text += new TextDecoder().decode(chunk.value) } }
        try { const data = JSON.parse(text); bridge = data.estado === 'PUENTE_LOCAL_OK' && data.isp_verificado === false } catch {}
      } else { void response.body?.cancel().catch(() => undefined) }
      results.push({ prueba: test.name, http: response.status, ok: test.expected.includes(response.status) && (test.name !== 'healthz_con_token' || bridge) })
    } catch { results.push({ prueba: test.name, http: null, ok: false, codigo: 'TRANSPORT_FAILED' }) }
  }
  return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: familyMode ? 'familias' : 'puente', pruebas: results,
    soloPruebasInofensivas: true, familiaPermitidaDocumentada: 12, familiasPositivasComprobadas: familyMode && results.every(r => r.ok),
    sinBasic: true, whitelistVpsCompletaAcreditada: false, escriturasISP: 0, importaciones: 0, recalculos: 0 } }
}
